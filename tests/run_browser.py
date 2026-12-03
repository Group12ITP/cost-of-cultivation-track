"""Create a disposable database, run the browser workflow and stop its server."""
from pathlib import Path
import os
import secrets
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

ROOT=Path(__file__).resolve().parents[1]

def main():
    sys.path.insert(0,str(ROOT))
    from coc_connect import app
    from coc_connect.config import workbook_path
    if not workbook_path().is_file():
        raise SystemExit("Provide the authorized workbook in data/imports or set COC_WORKBOOK_PATH.")
    port=int(os.environ.get("COC_BROWSER_TEST_PORT","8179"))
    with tempfile.TemporaryDirectory() as work:
        url=os.getenv("COC_EMPTY_BROWSER_DATABASE") or "sqlite:///"+str(Path(work)/"browser.sqlite3")
        engine=app.db.connect(url)
        app.db.migrate(engine)
        password=secrets.token_urlsafe(32)
        with engine.begin() as c:
            if c.scalar(app.db.select(app.db.users.c.id).limit(1)):
                raise RuntimeError("Use an empty browser test database.")
            app.new_user(c,"workflow-test",password,"System Administrator")
        engine.dispose()
        base=f"http://127.0.0.1:{port}"
        env=dict(os.environ,DATABASE_URL=url,COC_TEST_URL=base,COC_TEST_USER="workflow-test",COC_TEST_PASSWORD=password)
        server=subprocess.Popen([sys.executable,"-m","uvicorn","coc_connect.app:app","--host","127.0.0.1","--port",str(port),"--no-access-log"],env=env,cwd=ROOT)
        try:
            for _ in range(60):
                if server.poll() is not None:raise RuntimeError("Test server failed to start.")
                try:
                    with urlopen(base,timeout=1) as response:
                        if response.status==200:break
                except OSError:time.sleep(.3)
            subprocess.run(["node","tests/browser.cjs"],env=env,cwd=ROOT,check=True)
        finally:server.terminate();server.wait(timeout=10)

if __name__=="__main__":main()
