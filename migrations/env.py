from alembic import context
from coc_connect import database
from coc_connect import relations, sop_models

engine = database.connect()
with engine.connect() as connection:
    context.configure(
        connection=connection, target_metadata=database.meta, compare_type=True
    )
    with context.begin_transaction():
        context.run_migrations()
