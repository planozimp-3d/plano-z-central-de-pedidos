import { escape } from './quote.js';
import { supportSound } from './support-sound.js';
import { openUpdateHistory } from './updates.js';

const labels = { bug: 'Problema', sugestao: 'Sugestão' };
const dateTime = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});

export function openSupport(root, ctx) {
  root.innerHTML = `<div class="dashboard-panels">
    <section class="quote-card"><h2>Novo chamado</h2>
      <form class="form" data-support-form>
        <label>Tipo<select name="p_categoria" required><option value="bug">Problema no sistema</option><option value="sugestao">Sugestão</option></select></label>
        <label>Título<input name="p_titulo" maxlength="120" required></label>
        <label>Descrição<textarea name="p_descricao" maxlength="2500" rows="5" required></textarea></label>
        <div><button class="primary">Enviar ao suporte</button></div>
      </form>
    </section>
    <section class="quote-card"><h2>${ctx.admin ? 'Chamados da equipe' : 'Meus chamados'}</h2>
      ${
        ctx.notifications
          ? `<div class="actions"><button type="button" class="secondary" data-mark-alerts>Marcar avisos como lidos</button>
      <button type="button" class="secondary" data-native-alerts>Permitir avisos do navegador</button></div>
      <p class="muted" data-support-permission hidden role="status"></p>`
          : ''
      }
      <div class="actions">
        <button class="secondary" type="button" data-toggle-sound></button>
        <button class="secondary" type="button" data-test-sound>Testar som</button>
      </div>
      <p class="muted" data-sound-status role="status"></p>
      <div data-support-list aria-live="polite"></div>
      <button type="button" class="secondary" data-support-more hidden>Mais chamados</button>
    </section>
    <section class="quote-card support-update-history" id="support-update-history" tabindex="-1">
      <h2>Histórico de atualizações</h2>
      <div class="work-list" data-updates-list aria-live="polite"></div>
      <button type="button" class="secondary" data-updates-more hidden>Mais versões</button>
    </section>
  </div>`;
  const form = root.querySelector('[data-support-form]');
  const list = root.querySelector('[data-support-list]');
  const more = root.querySelector('[data-support-more]');
  let cursor = null;
  let loading = false;

  async function load(append = false) {
    if (loading) return;
    loading = true;
    more.disabled = true;
    if (!append)
      list.innerHTML =
        '<div class="loading-skeleton" role="status" aria-label="Carregando chamados"><i></i><i></i><i></i></div>';
    try {
      const items = await ctx.api.rpc('listar_suporte', { p_antes: append ? cursor : null });
      const markup = items
        .map(
          (item) => `<article class="queue-card support-ticket">
        <div><p class="code">#${item.id} · ${labels[item.categoria]}</p><h3>${escape(item.titulo)}</h3>
          <p class="muted">${escape(item.autor)} · ${dateTime.format(new Date(item.criado_em))}</p>
          <p class="preline">${escape(item.descricao)}</p>
        </div>
        <span class="flag">${item.resolvido ? 'Resolvido' : 'Aberto'}</span>
        ${
          ctx.admin
            ? `<button type="button" class="secondary" data-ticket="${item.id}" data-reopen="${item.resolvido}">
          ${item.resolvido ? 'Reabrir' : 'Marcar como resolvido'}</button>`
            : ''
        }
      </article>`,
        )
        .join('');
      if (append) list.insertAdjacentHTML('beforeend', markup);
      else list.innerHTML = markup || '<p class="empty">Nenhum chamado registrado.</p>';
      cursor = items.at(-1)?.id ?? null;
      more.hidden = items.length < 50;
    } catch (error) {
      if (append) ctx.status(error.message, true);
      else list.textContent = error.message;
    } finally {
      loading = false;
      more.disabled = false;
    }
  }
  more.onclick = () => load(true);
  list.onclick = (event) => {
    const button = event.target.closest('[data-ticket]');
    if (button)
      ctx.run(
        () =>
          ctx.api.rpc('atualizar_suporte', {
            p_id: Number(button.dataset.ticket),
            p_resolvido: button.dataset.reopen !== 'true',
          }),
        'Chamado atualizado.',
        () => load(),
      );
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(form));
    ctx.run(
      () => ctx.api.rpc('enviar_suporte', fields),
      'Chamado enviado.',
      async () => {
        form.reset();
        await load();
        ctx.poll();
      },
    );
  };
  const soundToggle = root.querySelector('[data-toggle-sound]');
  if (soundToggle) {
    const soundStatus = root.querySelector('[data-sound-status]');
    const soundTest = root.querySelector('[data-test-sound]');
    const updateSoundControls = () => {
      soundToggle.textContent = ctx.sound.enabled
        ? 'Desativar som dos avisos'
        : 'Ativar som dos avisos';
      soundStatus.textContent = ctx.sound.supported
        ? ctx.sound.enabled
          ? 'Som ativado neste navegador.'
          : 'Som desativado neste navegador.'
        : 'Este navegador não disponibiliza som para os avisos da Central.';
      soundToggle.disabled = soundTest.disabled = !ctx.sound.supported;
    };
    soundToggle.onclick = async () => {
      soundToggle.disabled = soundTest.disabled = true;
      const changed = await ctx.setSound(!ctx.sound.enabled);
      updateSoundControls();
      if (!changed)
        soundStatus.textContent =
          'Não foi possível ativar o som. Confira se a aba está silenciada e tente novamente.';
    };
    soundTest.onclick = async () => {
      soundTest.disabled = true;
      try {
        const played = await ctx.sound.test();
        soundStatus.textContent = played
          ? 'Som de teste reproduzido.'
          : 'Não foi possível reproduzir o som de teste.';
      } finally {
        soundTest.disabled = false;
      }
    };
    soundToggle.addEventListener('support-sound-changed', updateSoundControls);
    updateSoundControls();
  }
  const read = root.querySelector('[data-mark-alerts]');
  if (read)
    read.onclick = () => ctx.run(ctx.markRead, 'Avisos marcados como lidos.', async () => {});
  const native = root.querySelector('[data-native-alerts]');
  if (native)
    native.onclick = async () => {
      const output = root.querySelector('[data-support-permission]');
      output.hidden = false;
      try {
        if (!('Notification' in window)) throw new Error();
        const permission = await Notification.requestPermission();
        output.textContent =
          permission === 'granted'
            ? 'Avisos do navegador ativados nesta sessão enquanto a Central estiver aberta.'
            : 'Os avisos continuam disponíveis no pop-up da Central.';
      } catch {
        output.textContent = 'Este navegador usa os avisos na própria Central.';
      }
    };
  openUpdateHistory(root, ctx.api, ctx.updatesPoll);
  load();
}

export function supportAlerts({ panel, badge, openPage, status }) {
  const originalTitle = document.title;
  const output = panel.querySelector('[data-alert-text]');
  const sound = supportSound();
  const popupSound = panel.querySelector('[data-alert-sound]');
  async function setSound(value) {
    const changed = await sound.setEnabled(value);
    popupSound.hidden = !sound.supported || sound.enabled;
    document
      .querySelector('[data-toggle-sound]')
      ?.dispatchEvent(new Event('support-sound-changed'));
    return changed;
  }
  popupSound.onclick = async () => {
    popupSound.disabled = true;
    try {
      if (!(await setSound(true))) status('Não foi possível ativar o som do aviso.', true);
    } finally {
      popupSound.disabled = false;
    }
  };
  let api = null,
    ids = [],
    heard = new Set(),
    timer,
    revision = 0,
    busy = false;
  function display(total) {
    document.title = total ? `(${total}) ${originalTitle}` : originalTitle;
    badge.hidden = !total;
    badge.textContent = total > 99 ? '99+' : String(total);
  }
  function close() {
    panel.hidden = true;
  }
  async function poll() {
    if (!api || busy) return;
    const source = api,
      version = revision;
    busy = true;
    try {
      const result = await api.rpc('notificacoes_suporte');
      if (version !== revision || source !== api) return;
      ids = result.ids;
      const fresh = ids.some((id) => !heard.has(id));
      heard = new Set(ids);
      display(result.total);
      if (!result.total) {
        sound.clear();
        close();
      }
      if (fresh && result.total) {
        const summary =
          result.total === 1
            ? 'Um novo chamado de suporte.'
            : `${result.total} chamados de suporte pendentes de leitura.`;
        output.textContent = summary;
        panel.hidden = false;
        popupSound.hidden = !sound.supported || sound.enabled;
        const played = sound.notify();
        if (document.hidden && globalThis.Notification?.permission === 'granted') {
          try {
            const notice = new Notification('Suporte · Plano Z', {
              body: summary,
              tag: 'plano-z-suporte',
              silent: played,
              icon: './assets/plano-z.png',
            });
            notice.onclick = () => {
              window.focus();
              openPage();
              notice.close();
            };
          } catch {
            /* o pop-up na Central continua disponível */
          }
        }
      }
    } catch {
      /* tenta na próxima consulta */
    } finally {
      if (version === revision) busy = false;
    }
  }
  async function markRead() {
    if (!api || !ids.length) return;
    await api.rpc('ler_notificacoes_suporte', { p_ids: ids });
    // Um poll iniciado antes da confirmação não pode repor o contador antigo.
    revision++;
    busy = false;
    close();
    await poll();
  }
  panel.querySelector('[data-alert-close]').onclick = close;
  panel.querySelector('[data-alert-open]').onclick = async () => {
    openPage();
    try {
      await markRead();
    } catch (error) {
      status(error.message, true);
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) poll();
  });
  return {
    poll,
    markRead,
    sound,
    setSound,
    configure(source) {
      if (timer) clearInterval(timer);
      api = source;
      revision++;
      busy = false;
      ids = [];
      heard.clear();
      display(0);
      sound.clear();
      close();
      if (api) {
        timer = setInterval(poll, 15000);
        poll();
      }
    },
  };
}
