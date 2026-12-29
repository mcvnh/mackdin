# The npm package's "pyscript" variant, plus the collector for paused programs (../collect-while-paused.patch).
JSFLAGS += -s ALLOW_MEMORY_GROWTH
EXPORTED_FUNCTIONS_EXTRA += ,_mp_js_collect_paused,_emscripten_stack_get_base
FROZEN_MANIFEST ?= variants/pyscript/manifest.py
JSFLAGS += -s ASSERTIONS=0
