# cislunar-eye build (ARCHITECTURE.md §13). Every Python step runs with -I; CLE_NOW (ISO UTC) pins "now".
#   make daily            network refresh + offline rebuild + tests   (unattended: ops/run.sh daily)
#   make build            offline: dist/data/*.js + dist/index.html
#   CLE_NOW=2026-10-21T13:00:00Z make states export validate
#   make one T=spektr-r   these targets only (cid[,cid]), rebuilt inside the last build's window; the rest stay as built
#   ops/refresh.sh spektr-r   the same, then on the LAN server (ops/server/deploy.sh one)
# One make = one window: CLE_NOW is fixed once here (wall clock floored to the hour when unset or empty, DW-01; the
# last build's window for goals that only read build/states, see PINNED) and exported to every step; each target echoes it. NEOCP objects are not scheduled: the viewer requests them one
# designation at a time; `make neocp-live` is a manual refresh of the catalog source neocp.tsv only.
PY    ?= $(HOME)/.venvs/astro313/bin/python
NODE  ?= node
CLE   := $(PY) -I scripts/cle.py
# Goals that only read build/states (one rebuilds just T first) take the window of the last states run
# (build/states_report.json now_utc) when CLE_NOW is unset: export draws only targets built in its own window (DW-02),
# so `make build` an hour after a build would otherwise draw none of them. Any goal list with states, all, daily ... is
# a new window as before.
STATES_REPORT ?= build/states_report.json
PINNED := one export validate site build sanity test-browser publish open
ifneq ($(filter one,$(MAKECMDGOALS)),)
ifeq ($(strip $(T)),)
$(error usage: make one T=cid[,cid]  (cids: the first column of catalog/master_list.tsv))
endif
endif
ifeq ($(strip $(CLE_NOW)),)
ifneq ($(strip $(MAKECMDGOALS)),)
ifeq ($(filter-out $(PINNED),$(MAKECMDGOALS)),)
CLE_NOW := $(shell $(PY) -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["now_utc"])' $(STATES_REPORT) 2>/dev/null)
ifeq ($(strip $(CLE_NOW))$(filter one,$(MAKECMDGOALS)),one)
$(error make one: no window in $(STATES_REPORT); run make daily (or make all) first)
endif
endif
endif
endif
ifeq ($(strip $(CLE_NOW)),)
CLE_NOW := $(shell date -u +%Y-%m-%dT%H:00:00Z)
endif
export CLE_NOW
DATE  := $(firstword $(subst T, ,$(CLE_NOW)))
NOW    = @echo "== $@  CLE_NOW=$(CLE_NOW)"
# SOURCES = build_master.SOURCES (the merged files only; horizons_all_spacecraft / neocpsat_spektr_rg_history are not sources)
SOURCES := $(wildcard $(addprefix catalog/sources/,$(addsuffix .tsv,news horizons lunarmission billgray neocpsat rocketdebris spacetrack neocp manual)))
# make extract EXTRACT_FLAGS=--offline skips the Space-Track extractor (also skipped without credentials)
EXTRACT_FLAGS ?=
# make sweep re-probes Horizons only when the audit table's sweep is older than this (days); FORCE=1 re-probes now
SWEEP_MAX_AGE_D ?= 7
LAUNCHD := $(HOME)/Library/LaunchAgents
AGENTS  := com.cislunar-eye.daily
# the retired hourly update-neocp agent: install-launchd and uninstall-launchd unload it and remove its plist
LEGACY  := com.cislunar-eye.neocp

.PHONY: now setup extract sweep catalog neocp-live update-horizons update-gp update-fits tles-status \
        states export validate site build test fixture test-browser sanity status open serve publish install-launchd uninstall-launchd stations \
        prune prune-apply all daily weekly one

now:
	$(NOW)

setup:
	npm ci
	test ! -f scripts/import_mmx.py || $(PY) -I scripts/import_mmx.py

extract:                              # offline, idempotent: scripts/extract_*.py -> catalog/sources/*.tsv (DW-08)
	$(NOW)
	test ! -f scripts/extract_all.py || $(PY) -I scripts/extract_all.py $(EXTRACT_FLAGS)

sweep:                                # Horizons, non-fatal: re-probe the in-scope IDs for this window once the audit is > SWEEP_MAX_AGE_D old (DW-08)
	$(NOW)
	-test ! -f scripts/horizons_sweep.py || $(PY) -I scripts/horizons_sweep.py --now $(CLE_NOW) --in-scope-only $(if $(filter 1,$(FORCE)),,--max-age $(SWEEP_MAX_AGE_D))

catalog:                              # validate the merged sources (C4), merge, show what changed (C5, non-fatal)
	$(NOW)
	$(PY) -I scripts/validate_source_tsv.py $(SOURCES)
	$(PY) -I scripts/build_master.py --now $(DATE)
	-git diff --stat -- catalog/

neocp-live:                           # manual, network, non-fatal: refresh catalog/sources/neocp.tsv (not in daily; then make catalog)
	$(NOW)
	-$(PY) -I scripts/neocp_live.py

update-horizons:                      # network: Horizons snapshot for the Horizons-planned targets
	$(NOW)
	$(CLE) states --adapter horizons

update-gp:                            # network: fresh Space-Track gp + gp_history through the skill CLI, then the GP states
	$(NOW)
	$(CLE) states --adapter gp --fetch

update-fits:                          # local find_orb re-runs, only when scripts/fits_changed.py exits 0 (inputs changed) or FORCE=1
	$(NOW)
	@if [ "$(FORCE)" = 1 ] || [ ! -f scripts/fits_changed.py ]; then rc=0; else $(PY) -I scripts/fits_changed.py; rc=$$?; fi; \
	case $$rc in 0) $(CLE) states --adapter fo && { test ! -f scripts/fits_changed.py || $(PY) -I scripts/fits_changed.py --mark || true; } ;; \
	              1) echo "update-fits: neocpsat inputs unchanged (FORCE=1 to rerun)" ;; *) exit $$rc ;; esac

tles-status:                          # read-only, non-fatal: never fetches into or pulls ~/tles
	$(NOW)
	-@git -C $(HOME)/tles log -1 --format='local  %h %ci %s'
	-@git -C $(HOME)/tles ls-remote origin HEAD | awk '{print "remote", substr($$1, 1, 7)}'

states:                               # offline: cached snapshots -> build/states
	$(NOW)
	$(CLE) states --offline

export:
	$(NOW)
	$(CLE) export

validate:
	$(NOW)
	$(CLE) validate

site:
	$(NOW)
	$(NODE) scripts/build_site.mjs

build: export site

stations:                             # MPC ground stations for the Inspector's site choice: ~/.find_orb/ObsCodes.htm -> web/assets/mpc_stations.json (committed)
	$(PY) -I scripts/build_stations.py

test:
	$(NOW)
	$(PY) -I -m unittest discover -s tests -p 'test_*.py'
	test ! -f package.json || npm test

fixture:                              # the browser tests' fixture page = npm run fixture + build:fixture (≈ 4 s; test-browser runs it first)
	CLE_NOW=2026-10-21T13:00:00Z $(PY) -I tests/fixtures/make_fixture.py
	$(NODE) scripts/build_site.mjs --data build/fixture/data --out build/fixture/index.html

test-browser: fixture                 # fixture page (rebuilt from this web/ code: a stale one tested old code on the server) + dist/index.html from file://; screenshots -> build/screens/
	$(NOW)
	$(NODE) tests/browser.mjs --dist

sanity:                               # numerical checks of dist/data (frames, Lagrange, regimes, GP vs Horizons) -> build/sanity_check.md
	$(NOW)
	$(PY) -I scripts/sanity_check.py > /dev/null; s=$$?; cat build/sanity_check.md | tail -4; exit $$s

status:                               # data ages (wall clock); exit 1 when the last daily > 36 h old (or failed)
	$(PY) -I scripts/status.py

open:
	open dist/index.html

serve:                                # local helper: dist/ + the on-request NEOCP API on http://127.0.0.1:8765/ (scripts/serve.py; Ctrl-C stops)
	$(PY) -I scripts/serve.py

publish:                              # push the built page (dist/index.html + dist/data) to gh-pages -> GitHub Pages; manual, after a refresh
	$(NOW)
	bash scripts/publish_pages.sh

prune:                                # dry run: what prune-apply would delete / gzip under work/cache/{fo,horizons_eph} (EFF-9, DW-05)
	$(NOW)
	$(PY) -I scripts/prune.py

prune-apply:                          # keep the stamps build/ references (+ the previous fit per target, + the 2 newest Horizons), gzip unchosen ephem.txt, delete the rest
	$(NOW)
	$(PY) -I scripts/prune.py --apply

install-launchd:                      # opt-in (ARCHITECTURE Q8): copy ops/launchd/*.plist to ~/Library/LaunchAgents and load them
	@echo "installing $(AGENTS) into $(LAUNCHD): daily at 01:30 local, via ops/run.sh (logs: work/logs/)"
	mkdir -p $(LAUNCHD) work/logs
	for a in $(LEGACY); do launchctl bootout gui/$$(id -u)/$$a 2>/dev/null; rm -f $(LAUNCHD)/$$a.plist; done
	for a in $(AGENTS); do cp ops/launchd/$$a.plist $(LAUNCHD)/$$a.plist; launchctl bootout gui/$$(id -u)/$$a 2>/dev/null; \
	  launchctl bootstrap gui/$$(id -u) $(LAUNCHD)/$$a.plist; done
	launchctl list | grep cislunar-eye

uninstall-launchd:                    # unload the agents (and the legacy hourly one) and remove the plists; nothing else changes
	@echo "unloading $(AGENTS) $(LEGACY) and removing them from $(LAUNCHD)"
	for a in $(AGENTS) $(LEGACY); do launchctl bootout gui/$$(id -u)/$$a 2>/dev/null; rm -f $(LAUNCHD)/$$a.plist; done

all: states export validate site     # then: make test test-browser sanity

# one: new inputs offline (extract --offline + catalog, incl. <SOURCE> local fits), then only T's states, online
# for its own adapter (Horizons re-probes the solution once the cached probe is > 20 h old, --fetch pulls its Space-Track
# GP set, find_orb refits), then export site: the page. The reports and checks (validate, sanity, tests) are the daily's.
# The other targets keep their states (a note names those the catalog moved). ops/refresh.sh: this, then the LAN server.
one: EXTRACT_FLAGS = --offline
one: extract catalog
	$(NOW)
	$(CLE) states --only $(T) --fetch
	$(MAKE) --no-print-directory export site

weekly: neocp-live daily              # the LAN server's weekly job (ops/server/weekly.sh): NEOCP catalog source, then the full refresh

daily: extract sweep catalog update-horizons update-gp tles-status update-fits states export validate site test sanity test-browser  # then prune (EFF-9), non-fatal
	$(NOW)
	-$(PY) -I scripts/prune.py --apply
