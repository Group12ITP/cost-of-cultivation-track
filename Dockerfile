FROM python:3.13-slim
WORKDIR /srv/coc
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && useradd --system --create-home coc

COPY coc_connect/ ./coc_connect/
COPY migrations/ ./migrations/
COPY scripts/ ./scripts/
COPY alembic.ini ./
RUN mkdir -p data/imports

USER coc
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn coc_connect.app:app --host 0.0.0.0 --port 8000"]
