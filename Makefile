# Feels Like — common tasks. The generated data is committed, so `make dev`
# works straight after cloning; `make data` rebuilds it from Overture.

PY ?= python3

.PHONY: setup data test dev build e2e

setup:            ## install the pipeline and app dependencies
	$(PY) -m pip install -r pipeline/requirements.txt
	cd web && npm ci

data:             ## download Overture slices and rebuild everything in web/public/data
	$(PY) pipeline/fetch.py
	$(PY) pipeline/build_cities.py
	$(PY) pipeline/build_streets.py
	$(PY) pipeline/extract_basemap.py
	$(PY) pipeline/extract_world.py

test:             ## pipeline + app unit tests
	$(PY) -m pytest pipeline/tests -q
	cd web && npx tsc -b && npm test

dev:              ## run the app locally with hot reload
	cd web && npm run dev

build:            ## production build into web/dist
	cd web && npm run build

e2e:              ## browser tests against a local production build
	cd web && npm run e2e
