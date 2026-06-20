import sqlite3
import os
from datetime import datetime
from flask import Flask, jsonify, request, render_template, g

app = Flask(__name__)
DATABASE = os.path.join(os.path.dirname(__file__), 'card_report.db')


# ---------------------------------------------------------------------------
# Database helpers
# ---------------------------------------------------------------------------

def get_db():
    db = getattr(g, '_database', None)
    if db is None:
        db = g._database = sqlite3.connect(DATABASE)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
    return db


@app.teardown_appcontext
def close_connection(exception):
    db = getattr(g, '_database', None)
    if db is not None:
        db.close()


def query_db(query, args=(), one=False):
    cur = get_db().execute(query, args)
    rv = cur.fetchall()
    cur.close()
    return (rv[0] if rv else None) if one else rv


def execute_db(query, args=()):
    db = get_db()
    cur = db.execute(query, args)
    db.commit()
    return cur


def row_to_dict(row):
    if row is None:
        return None
    return dict(row)


def rows_to_list(rows):
    return [dict(r) for r in rows]


def compute_stock(row):
    d = dict(row) if not isinstance(row, dict) else row
    inv = (d.get('quantity') or 0) * (d.get('avg_price') or 0)
    val = (d.get('quantity') or 0) * (d.get('current_price') or 0)
    pnl = val - inv
    pnl_pct = round((pnl / inv * 100), 2) if inv > 0 else 0.0
    d['total_investment'] = round(inv, 2)
    d['current_value'] = round(val, 2)
    d['pnl'] = round(pnl, 2)
    d['pnl_pct'] = pnl_pct
    return d


# ---------------------------------------------------------------------------
# Schema initialisation
# ---------------------------------------------------------------------------

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    description TEXT,
    manager     TEXT,
    status      TEXT    NOT NULL DEFAULT '진행중',
    progress    INTEGER NOT NULL DEFAULT 0,
    start_date  TEXT,
    end_date    TEXT,
    created_at  TEXT    NOT NULL,
    updated_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS issues (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id      INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    title           TEXT    NOT NULL,
    description     TEXT,
    location        TEXT,
    priority        TEXT    NOT NULL DEFAULT '보통',
    status          TEXT    NOT NULL DEFAULT '미처리',
    reporter        TEXT,
    assigned_to     TEXT,
    created_at      TEXT    NOT NULL,
    resolved_at     TEXT,
    resolution_note TEXT
);

CREATE TABLE IF NOT EXISTS instructions (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    from_person      TEXT    NOT NULL DEFAULT '사장님',
    title            TEXT    NOT NULL,
    content          TEXT,
    priority         TEXT    NOT NULL DEFAULT '일반',
    status           TEXT    NOT NULL DEFAULT '미완료',
    deadline         TEXT,
    created_at       TEXT    NOT NULL,
    completed_at     TEXT,
    completion_note  TEXT
);

CREATE TABLE IF NOT EXISTS stocks (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ticker        TEXT    NOT NULL DEFAULT '',
    name          TEXT    NOT NULL,
    market        TEXT    NOT NULL DEFAULT 'KOSPI',
    quantity      REAL    NOT NULL DEFAULT 0,
    avg_price     REAL    NOT NULL DEFAULT 0,
    current_price REAL    NOT NULL DEFAULT 0,
    currency      TEXT    NOT NULL DEFAULT 'KRW',
    memo          TEXT    NOT NULL DEFAULT '',
    bought_date   TEXT,
    created_at    TEXT    NOT NULL,
    updated_at    TEXT    NOT NULL
);
"""


def init_db():
    with app.app_context():
        db = get_db()
        for statement in SCHEMA.strip().split(';'):
            s = statement.strip()
            if s:
                db.execute(s)
        db.commit()


# ---------------------------------------------------------------------------
# Routes – pages
# ---------------------------------------------------------------------------

@app.route('/')
def index():
    return render_template('index.html')


@app.route('/static/sw.js')
def service_worker():
    from flask import send_from_directory, make_response
    resp = make_response(send_from_directory('static', 'sw.js'))
    resp.headers['Service-Worker-Allowed'] = '/'
    resp.headers['Cache-Control'] = 'no-cache'
    return resp


# ---------------------------------------------------------------------------
# Routes – dashboard
# ---------------------------------------------------------------------------

@app.route('/api/dashboard')
def dashboard():
    now = datetime.now().isoformat(sep=' ', timespec='seconds')

    # Project counts by status
    proj_rows = query_db(
        "SELECT status, COUNT(*) as cnt FROM projects GROUP BY status"
    )
    project_stats = {r['status']: r['cnt'] for r in proj_rows}
    project_total = sum(project_stats.values())

    # Issue counts by status
    issue_status_rows = query_db(
        "SELECT status, COUNT(*) as cnt FROM issues GROUP BY status"
    )
    issue_status = {r['status']: r['cnt'] for r in issue_status_rows}

    # Issue counts by priority
    issue_priority_rows = query_db(
        "SELECT priority, COUNT(*) as cnt FROM issues GROUP BY priority"
    )
    issue_priority = {r['priority']: r['cnt'] for r in issue_priority_rows}

    # Pending / in-progress instructions
    inst_rows = query_db(
        "SELECT status, COUNT(*) as cnt FROM instructions GROUP BY status"
    )
    inst_stats = {r['status']: r['cnt'] for r in inst_rows}

    # Recent projects (5)
    recent_projects = rows_to_list(
        query_db("SELECT id, name, status, progress, updated_at FROM projects ORDER BY updated_at DESC LIMIT 5")
    )

    # Recent issues (5)
    recent_issues = rows_to_list(
        query_db("SELECT id, title, priority, status, created_at FROM issues ORDER BY created_at DESC LIMIT 5")
    )

    # Urgent/incomplete instructions (5)
    urgent_instructions = rows_to_list(
        query_db(
            "SELECT id, from_person, title, priority, status, deadline FROM instructions "
            "WHERE status != '완료' ORDER BY CASE priority WHEN '긴급' THEN 0 ELSE 1 END, deadline ASC LIMIT 5"
        )
    )

    # Stocks summary
    stock_rows = rows_to_list(query_db("SELECT * FROM stocks ORDER BY updated_at DESC"))
    stocks_computed = [compute_stock(s) for s in stock_rows]
    profit_count = sum(1 for s in stocks_computed if s['pnl'] > 0)
    loss_count   = sum(1 for s in stocks_computed if s['pnl'] < 0)
    krw_inv = sum(s['total_investment'] for s in stocks_computed if s['currency'] == 'KRW')
    krw_val = sum(s['current_value']    for s in stocks_computed if s['currency'] == 'KRW')
    usd_inv = sum(s['total_investment'] for s in stocks_computed if s['currency'] == 'USD')
    usd_val = sum(s['current_value']    for s in stocks_computed if s['currency'] == 'USD')
    top_stocks = sorted(stocks_computed, key=lambda x: abs(x['pnl_pct']), reverse=True)[:5]

    return jsonify({
        'projects': {
            'total': project_total,
            'by_status': project_stats,
        },
        'issues': {
            'total': sum(issue_status.values()),
            'by_status': issue_status,
            'by_priority': issue_priority,
        },
        'instructions': {
            'total': sum(inst_stats.values()),
            'by_status': inst_stats,
            'pending': inst_stats.get('미완료', 0) + inst_stats.get('진행중', 0),
        },
        'stocks': {
            'count': len(stocks_computed),
            'profit_count': profit_count,
            'loss_count': loss_count,
            'krw': {
                'investment': round(krw_inv),
                'current_value': round(krw_val),
                'pnl': round(krw_val - krw_inv),
            },
            'usd': {
                'investment': round(usd_inv, 2),
                'current_value': round(usd_val, 2),
                'pnl': round(usd_val - usd_inv, 2),
            },
            'top': top_stocks,
        },
        'recent_projects': recent_projects,
        'recent_issues': recent_issues,
        'urgent_instructions': urgent_instructions,
        'generated_at': now,
    })


# ---------------------------------------------------------------------------
# Routes – projects CRUD
# ---------------------------------------------------------------------------

@app.route('/api/projects', methods=['GET'])
def list_projects():
    status_filter = request.args.get('status', '')
    search = request.args.get('search', '')
    if status_filter and search:
        rows = query_db(
            "SELECT * FROM projects WHERE status=? AND (name LIKE ? OR manager LIKE ?) ORDER BY updated_at DESC",
            (status_filter, f'%{search}%', f'%{search}%')
        )
    elif status_filter:
        rows = query_db(
            "SELECT * FROM projects WHERE status=? ORDER BY updated_at DESC",
            (status_filter,)
        )
    elif search:
        rows = query_db(
            "SELECT * FROM projects WHERE name LIKE ? OR manager LIKE ? ORDER BY updated_at DESC",
            (f'%{search}%', f'%{search}%')
        )
    else:
        rows = query_db("SELECT * FROM projects ORDER BY updated_at DESC")
    return jsonify(rows_to_list(rows))


@app.route('/api/projects/<int:pid>', methods=['GET'])
def get_project(pid):
    row = query_db("SELECT * FROM projects WHERE id=?", (pid,), one=True)
    if row is None:
        return jsonify({'error': '프로젝트를 찾을 수 없습니다.'}), 404
    return jsonify(row_to_dict(row))


@app.route('/api/projects', methods=['POST'])
def create_project():
    data = request.get_json(force=True)
    now = datetime.now().isoformat(sep=' ', timespec='seconds')
    cur = execute_db(
        "INSERT INTO projects (name, description, manager, status, progress, start_date, end_date, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            data.get('name', '').strip(),
            data.get('description', ''),
            data.get('manager', ''),
            data.get('status', '진행중'),
            int(data.get('progress', 0)),
            data.get('start_date') or None,
            data.get('end_date') or None,
            now, now,
        )
    )
    row = query_db("SELECT * FROM projects WHERE id=?", (cur.lastrowid,), one=True)
    return jsonify(row_to_dict(row)), 201


@app.route('/api/projects/<int:pid>', methods=['PUT'])
def update_project(pid):
    row = query_db("SELECT * FROM projects WHERE id=?", (pid,), one=True)
    if row is None:
        return jsonify({'error': '프로젝트를 찾을 수 없습니다.'}), 404
    data = request.get_json(force=True)
    now = datetime.now().isoformat(sep=' ', timespec='seconds')
    execute_db(
        "UPDATE projects SET name=?, description=?, manager=?, status=?, progress=?, "
        "start_date=?, end_date=?, updated_at=? WHERE id=?",
        (
            data.get('name', row['name']).strip(),
            data.get('description', row['description']),
            data.get('manager', row['manager']),
            data.get('status', row['status']),
            int(data.get('progress', row['progress'])),
            data.get('start_date') or None,
            data.get('end_date') or None,
            now, pid,
        )
    )
    updated = query_db("SELECT * FROM projects WHERE id=?", (pid,), one=True)
    return jsonify(row_to_dict(updated))


@app.route('/api/projects/<int:pid>', methods=['DELETE'])
def delete_project(pid):
    row = query_db("SELECT id FROM projects WHERE id=?", (pid,), one=True)
    if row is None:
        return jsonify({'error': '프로젝트를 찾을 수 없습니다.'}), 404
    execute_db("DELETE FROM projects WHERE id=?", (pid,))
    return jsonify({'message': '삭제되었습니다.'})


# ---------------------------------------------------------------------------
# Routes – issues CRUD
# ---------------------------------------------------------------------------

@app.route('/api/issues', methods=['GET'])
def list_issues():
    status_filter = request.args.get('status', '')
    priority_filter = request.args.get('priority', '')
    project_filter = request.args.get('project_id', '')
    search = request.args.get('search', '')

    conditions = []
    args = []

    if status_filter:
        conditions.append("i.status=?")
        args.append(status_filter)
    if priority_filter:
        conditions.append("i.priority=?")
        args.append(priority_filter)
    if project_filter:
        conditions.append("i.project_id=?")
        args.append(project_filter)
    if search:
        conditions.append("(i.title LIKE ? OR i.location LIKE ? OR i.reporter LIKE ?)")
        args += [f'%{search}%', f'%{search}%', f'%{search}%']

    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    rows = query_db(
        f"SELECT i.*, p.name as project_name FROM issues i "
        f"LEFT JOIN projects p ON i.project_id = p.id {where} ORDER BY "
        f"CASE i.priority WHEN '긴급' THEN 0 WHEN '높음' THEN 1 WHEN '보통' THEN 2 ELSE 3 END, i.created_at DESC",
        args
    )
    return jsonify(rows_to_list(rows))


@app.route('/api/issues/<int:iid>', methods=['GET'])
def get_issue(iid):
    row = query_db(
        "SELECT i.*, p.name as project_name FROM issues i LEFT JOIN projects p ON i.project_id=p.id WHERE i.id=?",
        (iid,), one=True
    )
    if row is None:
        return jsonify({'error': '이슈를 찾을 수 없습니다.'}), 404
    return jsonify(row_to_dict(row))


@app.route('/api/issues', methods=['POST'])
def create_issue():
    data = request.get_json(force=True)
    now = datetime.now().isoformat(sep=' ', timespec='seconds')
    project_id = data.get('project_id') or None
    cur = execute_db(
        "INSERT INTO issues (project_id, title, description, location, priority, status, reporter, assigned_to, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            project_id,
            data.get('title', '').strip(),
            data.get('description', ''),
            data.get('location', ''),
            data.get('priority', '보통'),
            data.get('status', '미처리'),
            data.get('reporter', ''),
            data.get('assigned_to', ''),
            now,
        )
    )
    row = query_db(
        "SELECT i.*, p.name as project_name FROM issues i LEFT JOIN projects p ON i.project_id=p.id WHERE i.id=?",
        (cur.lastrowid,), one=True
    )
    return jsonify(row_to_dict(row)), 201


@app.route('/api/issues/<int:iid>', methods=['PUT'])
def update_issue(iid):
    row = query_db("SELECT * FROM issues WHERE id=?", (iid,), one=True)
    if row is None:
        return jsonify({'error': '이슈를 찾을 수 없습니다.'}), 404
    data = request.get_json(force=True)
    now = datetime.now().isoformat(sep=' ', timespec='seconds')

    new_status = data.get('status', row['status'])
    resolved_at = row['resolved_at']
    if new_status == '완료' and row['status'] != '완료':
        resolved_at = now
    elif new_status != '완료':
        resolved_at = None

    project_id = data.get('project_id') or None

    execute_db(
        "UPDATE issues SET project_id=?, title=?, description=?, location=?, priority=?, status=?, "
        "reporter=?, assigned_to=?, resolved_at=?, resolution_note=? WHERE id=?",
        (
            project_id,
            data.get('title', row['title']).strip(),
            data.get('description', row['description']),
            data.get('location', row['location']),
            data.get('priority', row['priority']),
            new_status,
            data.get('reporter', row['reporter']),
            data.get('assigned_to', row['assigned_to']),
            resolved_at,
            data.get('resolution_note', row['resolution_note']),
            iid,
        )
    )
    updated = query_db(
        "SELECT i.*, p.name as project_name FROM issues i LEFT JOIN projects p ON i.project_id=p.id WHERE i.id=?",
        (iid,), one=True
    )
    return jsonify(row_to_dict(updated))


@app.route('/api/issues/<int:iid>', methods=['DELETE'])
def delete_issue(iid):
    row = query_db("SELECT id FROM issues WHERE id=?", (iid,), one=True)
    if row is None:
        return jsonify({'error': '이슈를 찾을 수 없습니다.'}), 404
    execute_db("DELETE FROM issues WHERE id=?", (iid,))
    return jsonify({'message': '삭제되었습니다.'})


# ---------------------------------------------------------------------------
# Routes – instructions CRUD
# ---------------------------------------------------------------------------

@app.route('/api/instructions', methods=['GET'])
def list_instructions():
    status_filter = request.args.get('status', '')
    from_filter = request.args.get('from_person', '')
    priority_filter = request.args.get('priority', '')
    search = request.args.get('search', '')

    conditions = []
    args = []

    if status_filter:
        conditions.append("status=?")
        args.append(status_filter)
    if from_filter:
        conditions.append("from_person=?")
        args.append(from_filter)
    if priority_filter:
        conditions.append("priority=?")
        args.append(priority_filter)
    if search:
        conditions.append("(title LIKE ? OR content LIKE ?)")
        args += [f'%{search}%', f'%{search}%']

    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    rows = query_db(
        f"SELECT * FROM instructions {where} ORDER BY "
        f"CASE priority WHEN '긴급' THEN 0 ELSE 1 END, "
        f"CASE status WHEN '미완료' THEN 0 WHEN '진행중' THEN 1 ELSE 2 END, created_at DESC",
        args
    )
    return jsonify(rows_to_list(rows))


@app.route('/api/instructions/<int:iid>', methods=['GET'])
def get_instruction(iid):
    row = query_db("SELECT * FROM instructions WHERE id=?", (iid,), one=True)
    if row is None:
        return jsonify({'error': '지시사항을 찾을 수 없습니다.'}), 404
    return jsonify(row_to_dict(row))


@app.route('/api/instructions', methods=['POST'])
def create_instruction():
    data = request.get_json(force=True)
    now = datetime.now().isoformat(sep=' ', timespec='seconds')
    cur = execute_db(
        "INSERT INTO instructions (from_person, title, content, priority, status, deadline, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            data.get('from_person', '사장님'),
            data.get('title', '').strip(),
            data.get('content', ''),
            data.get('priority', '일반'),
            data.get('status', '미완료'),
            data.get('deadline') or None,
            now,
        )
    )
    row = query_db("SELECT * FROM instructions WHERE id=?", (cur.lastrowid,), one=True)
    return jsonify(row_to_dict(row)), 201


@app.route('/api/instructions/<int:iid>', methods=['PUT'])
def update_instruction(iid):
    row = query_db("SELECT * FROM instructions WHERE id=?", (iid,), one=True)
    if row is None:
        return jsonify({'error': '지시사항을 찾을 수 없습니다.'}), 404
    data = request.get_json(force=True)
    now = datetime.now().isoformat(sep=' ', timespec='seconds')

    new_status = data.get('status', row['status'])
    completed_at = row['completed_at']
    if new_status == '완료' and row['status'] != '완료':
        completed_at = now
    elif new_status != '완료':
        completed_at = None

    execute_db(
        "UPDATE instructions SET from_person=?, title=?, content=?, priority=?, status=?, "
        "deadline=?, completed_at=?, completion_note=? WHERE id=?",
        (
            data.get('from_person', row['from_person']),
            data.get('title', row['title']).strip(),
            data.get('content', row['content']),
            data.get('priority', row['priority']),
            new_status,
            data.get('deadline') or None,
            completed_at,
            data.get('completion_note', row['completion_note']),
            iid,
        )
    )
    updated = query_db("SELECT * FROM instructions WHERE id=?", (iid,), one=True)
    return jsonify(row_to_dict(updated))


@app.route('/api/instructions/<int:iid>', methods=['DELETE'])
def delete_instruction(iid):
    row = query_db("SELECT id FROM instructions WHERE id=?", (iid,), one=True)
    if row is None:
        return jsonify({'error': '지시사항을 찾을 수 없습니다.'}), 404
    execute_db("DELETE FROM instructions WHERE id=?", (iid,))
    return jsonify({'message': '삭제되었습니다.'})


# ---------------------------------------------------------------------------
# Routes – stocks CRUD
# ---------------------------------------------------------------------------

@app.route('/api/stocks/summary', methods=['GET'])
def stocks_summary_route():
    rows = rows_to_list(query_db("SELECT * FROM stocks"))
    computed = [compute_stock(s) for s in rows]
    profit_count = sum(1 for s in computed if s['pnl'] > 0)
    loss_count   = sum(1 for s in computed if s['pnl'] < 0)
    krw_inv = sum(s['total_investment'] for s in computed if s['currency'] == 'KRW')
    krw_val = sum(s['current_value']    for s in computed if s['currency'] == 'KRW')
    usd_inv = sum(s['total_investment'] for s in computed if s['currency'] == 'USD')
    usd_val = sum(s['current_value']    for s in computed if s['currency'] == 'USD')
    return jsonify({
        'count': len(computed),
        'profit_count': profit_count,
        'loss_count': loss_count,
        'krw': {
            'investment': round(krw_inv),
            'current_value': round(krw_val),
            'pnl': round(krw_val - krw_inv),
        },
        'usd': {
            'investment': round(usd_inv, 2),
            'current_value': round(usd_val, 2),
            'pnl': round(usd_val - usd_inv, 2),
        },
    })


@app.route('/api/stocks', methods=['GET'])
def list_stocks():
    market_filter   = request.args.get('market', '')
    currency_filter = request.args.get('currency', '')
    search          = request.args.get('search', '')

    conditions, args = [], []
    if market_filter:
        conditions.append("market=?"); args.append(market_filter)
    if currency_filter:
        conditions.append("currency=?"); args.append(currency_filter)
    if search:
        conditions.append("(name LIKE ? OR ticker LIKE ?)")
        args += [f'%{search}%', f'%{search}%']

    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    rows = query_db(f"SELECT * FROM stocks {where} ORDER BY updated_at DESC", args)
    return jsonify([compute_stock(r) for r in rows_to_list(rows)])


@app.route('/api/stocks/<int:sid>', methods=['GET'])
def get_stock(sid):
    row = query_db("SELECT * FROM stocks WHERE id=?", (sid,), one=True)
    if row is None:
        return jsonify({'error': '종목을 찾을 수 없습니다.'}), 404
    return jsonify(compute_stock(row_to_dict(row)))


@app.route('/api/stocks', methods=['POST'])
def create_stock():
    data = request.get_json(force=True)
    now = datetime.now().isoformat(sep=' ', timespec='seconds')
    cur = execute_db(
        "INSERT INTO stocks (ticker, name, market, quantity, avg_price, current_price, currency, memo, bought_date, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            data.get('ticker', '').strip(),
            data.get('name', '').strip(),
            data.get('market', 'KOSPI'),
            float(data.get('quantity', 0) or 0),
            float(data.get('avg_price', 0) or 0),
            float(data.get('current_price', 0) or 0),
            data.get('currency', 'KRW'),
            data.get('memo', ''),
            data.get('bought_date') or None,
            now, now,
        )
    )
    row = query_db("SELECT * FROM stocks WHERE id=?", (cur.lastrowid,), one=True)
    return jsonify(compute_stock(row_to_dict(row))), 201


@app.route('/api/stocks/<int:sid>', methods=['PUT'])
def update_stock(sid):
    row = query_db("SELECT * FROM stocks WHERE id=?", (sid,), one=True)
    if row is None:
        return jsonify({'error': '종목을 찾을 수 없습니다.'}), 404
    data = request.get_json(force=True)
    now = datetime.now().isoformat(sep=' ', timespec='seconds')
    execute_db(
        "UPDATE stocks SET ticker=?, name=?, market=?, quantity=?, avg_price=?, current_price=?, "
        "currency=?, memo=?, bought_date=?, updated_at=? WHERE id=?",
        (
            data.get('ticker', row['ticker']).strip(),
            data.get('name', row['name']).strip(),
            data.get('market', row['market']),
            float(data.get('quantity', row['quantity']) or 0),
            float(data.get('avg_price', row['avg_price']) or 0),
            float(data.get('current_price', row['current_price']) or 0),
            data.get('currency', row['currency']),
            data.get('memo', row['memo']),
            data.get('bought_date') or None,
            now, sid,
        )
    )
    updated = query_db("SELECT * FROM stocks WHERE id=?", (sid,), one=True)
    return jsonify(compute_stock(row_to_dict(updated)))


@app.route('/api/stocks/<int:sid>', methods=['DELETE'])
def delete_stock(sid):
    row = query_db("SELECT id FROM stocks WHERE id=?", (sid,), one=True)
    if row is None:
        return jsonify({'error': '종목을 찾을 수 없습니다.'}), 404
    execute_db("DELETE FROM stocks WHERE id=?", (sid,))
    return jsonify({'message': '삭제되었습니다.'})


# ---------------------------------------------------------------------------
# Project list helper for dropdowns
# ---------------------------------------------------------------------------

@app.route('/api/projects/names', methods=['GET'])
def project_names():
    rows = query_db("SELECT id, name FROM projects ORDER BY name")
    return jsonify(rows_to_list(rows))


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

if __name__ == '__main__':
    init_db()
    app.run(debug=True, host='0.0.0.0', port=5000)
