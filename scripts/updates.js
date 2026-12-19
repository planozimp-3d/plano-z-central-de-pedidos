import { escape } from './quote.js';

const timestamp = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'America/Sao_Paulo',
});
const repository = 'https://github.com/planozimp-3d/plano-z-central-de-pedidos';

export function openUpdateHistory(root, api, refresh) {
  const list = root.querySelector('[data-updates-list]');
  const more = root.querySelector('[data-updates-more]');
  let cursor = null;
  async function load(append = false) {
    more.disabled = true;
    if (!append) list.textContent = 'Carregando histórico…';
    try {
      if (!append) await refresh();
      const rows = await api.rpc('historico_atualizacoes', {
        p_antes: append ? cursor?.publicada_em : null,
        p_sha: append ? cursor?.sha : null,
      });
      const html = rows
        .map(
          (update) => `<article class="queue-card update-record"><div>
        <h3>${escape(update.titulo)}</h3>
        <p class="muted">${timestamp.format(new Date(update.publicada_em))} · ${escape(update.sha.slice(0, 7))}</p>
        </div><a class="secondary" href="${repository}/commit/${escape(update.sha)}" target="_blank" rel="noopener noreferrer">Ver alterações</a>
      </article>`,
        )
        .join('');
      if (append) list.insertAdjacentHTML('beforeend', html);
      else list.innerHTML = html || '<p class="empty">Nenhuma versão publicada no histórico.</p>';
      cursor = rows.at(-1) ?? cursor;
      more.hidden = rows.length < 20;
    } catch {
      if (!append) list.textContent = 'O histórico não carregou. Tente novamente.';
      more.hidden = false;
      more.textContent = 'Tentar novamente';
      return;
    } finally {
      more.disabled = false;
    }
    more.textContent = 'Mais versões';
  }
  more.onclick = () => load(Boolean(cursor));
  load();
}

export function releaseAlerts({ popup, badge, openHistory, status, sound }) {
  const title = popup.querySelector('[data-update-title]');
  const date = popup.querySelector('[data-update-date]');
  let api = null,
    revision = 0,
    timer,
    checking,
    current = null,
    dismissed = new Set();

  function hide() {
    popup.hidden = true;
    badge.hidden = true;
    current = null;
  }

  function poll() {
    if (!api) return Promise.resolve();
    if (checking) return checking;
    const source = api,
      version = revision;
    checking = (async () => {
      try {
        try {
          await source.syncUpdates();
        } catch {
          /* as versões já registradas continuam disponíveis */
        }
        const update = await source.rpc('proxima_atualizacao');
        if (version !== revision || api !== source) return;
        if (!update || dismissed.has(update.sha)) {
          hide();
          return;
        }
        if (update.sha === current?.sha) return;
        current = update;
        title.textContent = update.titulo;
        date.textContent = timestamp.format(new Date(update.publicada_em));
        popup.hidden = false;
        badge.hidden = false;
        sound.notify();
      } catch {
        /* nova tentativa enquanto a Central estiver aberta */
      } finally {
        if (version === revision) checking = null;
      }
    })();
    return checking;
  }

  async function acknowledge() {
    if (!api || !current) return;
    const source = api,
      update = current,
      version = revision;
    try {
      await source.rpc('ler_atualizacao', { p_sha: update.sha });
      if (version !== revision || api !== source) return;
      dismissed.add(update.sha);
      if (current?.sha === update.sha) hide();
      poll();
    } catch (error) {
      status(error.message, true);
    }
  }

  popup.querySelector('[data-update-history]').onclick = () => {
    if (openHistory()) acknowledge();
  };
  popup.querySelector('[data-update-dismiss]').onclick = acknowledge;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) poll();
  });
  return {
    poll,
    configure(source) {
      clearInterval(timer);
      api = source;
      checking = null;
      revision++;
      dismissed = new Set();
      hide();
      if (api) {
        poll();
        timer = setInterval(poll, 60000);
      }
    },
  };
}
