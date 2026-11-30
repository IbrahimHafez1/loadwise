import json

import sublime
from LSP.plugin import AbstractPlugin, register_plugin, unregister_plugin


class LoadwisePlugin(AbstractPlugin):
    @classmethod
    def name(cls):
        return "loadwise"

    @classmethod
    def additional_variables(cls):
        return json.loads(sublime.load_resource("Packages/LSP-loadwise/runtime.json"))


def plugin_loaded():
    register_plugin(LoadwisePlugin)


def plugin_unloaded():
    unregister_plugin(LoadwisePlugin)
