# Loads a demo state (json.gz) into the parking API's Postgres tables (after its migrations ran).
import json, gzip, sys, subprocess, io, re
path, url = sys.argv[1], sys.argv[2]
s = json.load(gzip.open(path))
psql = ['psql', url, '-q', '-v', 'ON_ERROR_STOP=1']
def snake(c): return re.sub(r'[A-Z]', lambda m: '_' + m.group(0).lower(), c)
def doc_id(c, d):
    if c == 'commutes': return f"{d['employeeId']}@{d['siteId']}"
    if c == 'survey': return f"{d['employeeId']}@{d['year']}"
    if c == 'payrollMonths': return d['month']
    return d['id']
def esc(x): return x.replace('\\', '\\\\').replace('\t', '\\t').replace('\n', '\\n').replace('\r', '\\r')
tables = set(subprocess.run(psql + ['-At', '-c', "select table_name from information_schema.tables where table_schema='parking'"], capture_output=True, text=True, check=True).stdout.split())
for c, rows in s['collections'].items():
    t = snake(c)
    if t not in tables:
        print('skip', c, len(rows)); continue
    subprocess.run(psql + ['-c', f'truncate parking.{t}'], check=True)
    if not rows: continue
    buf = io.StringIO(); seen = set()
    for d in rows:
        i = doc_id(c, d)
        if i in seen: continue
        seen.add(i)
        e = d.get('employeeId'); e = esc(e) if isinstance(e, str) else '\\N'
        buf.write(f"{esc(i)}\t{e}\t{esc(json.dumps(d, ensure_ascii=False, separators=(',', ':')))}\n")
    subprocess.run(psql + ['-c', f'\\copy parking.{t} (id, employee_id, doc) from stdin'], input=buf.getvalue().encode(), check=True)
    print(c, len(seen))
# Values kept per month (ST10c) belong to the state they were computed on.
if 'kept' in tables: subprocess.run(psql + ['-c', 'truncate parking.kept'], check=True)
m = io.StringIO(); m.write('meta\t' + esc(json.dumps(s['meta'], ensure_ascii=False, separators=(',', ':'))) + '\n')
subprocess.run(psql + ['-c', "delete from parking.meta where key='meta'"], check=True)
subprocess.run(psql + ['-c', '\\copy parking.meta (key, value) from stdin'], input=m.getvalue().encode(), check=True)
print('meta loaded')
