
    // ------------------------------------------------------------------
    // Assembly: dictionaries, styles, and the official Subagent detail section
    // ------------------------------------------------------------------

    function registerDictionaries(locale) {
      try {
        return locale.register(NS, DICT);
      } catch {
        const disposers = [];
        for (const id of Object.keys(DICT)) {
          try { disposers.push(locale.register(NS, id, DICT[id])); } catch (error) { logError('dictionary ' + id, error); }
        }
        return () => { for (const dispose of disposers) dispose(); };
      }
    }

    function installStyles() {
      const style = document.createElement('style');
      style.setAttribute('data-plugin', PLUGIN_ID);
      style.textContent = CSS_PARTS.join('\n');
      document.head.appendChild(style);
      return () => { style.remove(); };
    }

    function PrioritySection({ subject, usePriorityGrants }) {
      if (subject?.kind !== 'item' || subject.id !== 'subagent') return null;
      return h(PrioritySettings, { usePriorityGrants });
    }

    function apply(ctx) {
      ctx.effect(() => registerDictionaries(ctx.locale), 'priority-subagent: dictionaries');
      ctx.effect(() => {
        try { HOST.translate = ctx.locale.bind(NS); } catch (error) { logError('locale.bind', error); }
        localeVersion.set((value) => value + 1);
        return () => { HOST.translate = null; };
      }, 'priority-subagent: translator');
      ctx.on('locale/change', () => localeVersion.set((value) => value + 1));
      ctx.effect(() => installStyles(), 'priority-subagent: styles');
      const grants = ctx.configForms.get('subagent-model-selection-settings');
      ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
        name: 'plugins.detail.section',
        id: 'priority-subagent',
        order: 12,
        locale: NS,
        inject: () => ({ hooks: { priorityGrants: grants } }),
      }, PrioritySection));
    }
