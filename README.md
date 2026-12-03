# COC Connect

A workbook-backed field programme management system for Sri Lankan Cost of Cultivation operations. COC Connect brings programme planning and workflow, field trips, samples, questionnaires, attendance, accommodation, and reporting into one MySQL workspace.

**Start here** · [Step-by-step setup for a new clone](docs/SETUP.md)

## Repository layout

```
coc_connect/                 FastAPI application and MySQL models
  workbook/                  Workbook parsing and reconciliation
  static/                    Browser UI, local illustrations and map data
data/imports/                Local workspace for an authorized source workbook
docs/                        Setup, API and workbook coverage
migrations/                  Alembic database schema
scripts/                     Migration, refresh and workbook review commands
tests/                       Backend and browser verification
compose.yaml                 Docker setup for the app and MySQL
start-local.ps1               Windows launcher for a native install
```

## Project documentation

- [Setup, first sign-in and importing the workbook](docs/SETUP.md)
- [Workbook coverage and office workflows](docs/WORKBOOK_COVERAGE.md)
- [Source reconciliation and open timeline flags](docs/DATA_QUALITY.md)
- [Operational register field mapping](docs/DIRECTORY_MAPPING.md)
- [COC and Crop Cut office workflows](docs/SOP_WORKFLOWS.md)
- [HTTP API](docs/API.md)

The application runs on Python 3.13 and MySQL 8. The interface is served by FastAPI, so starting the application requires no frontend build. Each installation starts with its own database and administrators. Place an authorized copy of the operational workbook in the local imports directory or upload it through **Data Synchronization**.


## Asset sources

The district geometry uses simplified 2022 boundaries from the Survey Department of Sri Lanka and HDX, distributed by geoBoundaries under CC BY 3.0 IGO. The house markers use the Department of Agriculture's published circuit accommodation locations. [Boundary data and licence](https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/9469f09/releaseData/gbHumanitarian/LKA/ADM2/geoBoundaries-LKA-ADM2-metaData.json) · [Circuit accommodation map](https://www.arcgis.com/apps/instant/minimalist/index.html?appid=e302ff0398364486a5fa1363fc0ba68e)

Inter and Motion are served locally with their licences in [the vendor assets directory](coc_connect/static/vendor/).
