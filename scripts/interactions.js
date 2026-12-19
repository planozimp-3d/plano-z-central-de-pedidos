const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
let activeWork = 0;

export function mountTheme(button) {
  const preference = window.matchMedia('(prefers-color-scheme: dark)');
  let chosen;
  try {
    chosen = localStorage.getItem('plano-z-tema');
  } catch {
    /* usa o sistema */
  }
  function render() {
    const dark = chosen ? chosen === 'escuro' : preference.matches;
    document.documentElement.dataset.theme = dark ? 'escuro' : 'claro';
    button.setAttribute('aria-pressed', String(dark));
    button.textContent = dark ? 'Tema claro' : 'Tema escuro';
  }
  button.onclick = () => {
    chosen = document.documentElement.dataset.theme === 'escuro' ? 'claro' : 'escuro';
    try {
      localStorage.setItem('plano-z-tema', chosen);
    } catch {
      /* mantém nesta sessão */
    }
    render();
  };
  preference.addEventListener('change', render);
  render();
}

export function busyStart() {
  activeWork++;
  const bar = document.getElementById('operation-progress');
  bar.hidden = false;
  return () => {
    activeWork = Math.max(0, activeWork - 1);
    bar.hidden = activeWork === 0;
  };
}

export function showSkeleton(root) {
  root.setAttribute('aria-busy', 'true');
  root.innerHTML =
    '<div class="loading-skeleton" role="status" aria-label="Carregando"><i></i><i></i><i></i></div>';
}

export function inputFeedback() {
  function update(field) {
    if (
      !field.matches('input:not([type=checkbox],[type=radio]), select, textarea') ||
      field.disabled ||
      field.readOnly
    )
      return;
    field.dataset.feedback = field.validity.valid ? (field.value ? 'ok' : '') : 'erro';
    if (field.validity.valid) field.removeAttribute('aria-invalid');
    else field.setAttribute('aria-invalid', 'true');
  }
  for (const type of ['focusout', 'change', 'invalid'])
    document.addEventListener(type, (event) => update(event.target), true);
  document.addEventListener('input', (event) => {
    if (event.target.dataset.feedback) update(event.target);
  });
  document.addEventListener('reset', (event) => {
    event.target.querySelectorAll('[data-feedback]').forEach((field) => {
      delete field.dataset.feedback;
      field.removeAttribute('aria-invalid');
    });
  });
}

export function particles(anchor) {
  if (reduce.matches || !anchor || anchor.hidden) return;
  const box = anchor.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const burst = document.createElement('span');
  burst.className = 'success-particles';
  burst.setAttribute('aria-hidden', 'true');
  burst.style.left = Math.round(box.left + Math.min(125, box.width / 2)) + 'px';
  burst.style.top = Math.round(box.top + box.height / 2) + 'px';
  for (let i = 0; i < 7; i++) {
    const speck = document.createElement('i');
    speck.style.setProperty('--angle', (i * 360) / 7 + 'deg');
    burst.append(speck);
  }
  const dialog = anchor.closest('dialog');
  (dialog?.open ? dialog : document.body).append(burst);
  setTimeout(() => burst.remove(), 700);
}

export function confirmHold(form) {
  const button = form.querySelector('[data-hold-confirm]');
  if (!button) return;
  const hint = form.querySelector('[data-hold-hint]');
  let timer,
    until = 0,
    ignoreClick = false,
    origin;
  function stop() {
    clearTimeout(timer);
    origin = null;
    button.classList.remove('holding');
  }
  function confirm() {
    stop();
    if (!form.reportValidity()) return;
    form.dataset.confirmed = 'yes';
    form.requestSubmit();
  }
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || button.disabled || !form.checkValidity()) return;
    ignoreClick = false;
    origin = { x: event.clientX, y: event.clientY };
    button.setPointerCapture?.(event.pointerId);
    button.classList.add('holding');
    timer = setTimeout(() => {
      ignoreClick = true;
      confirm();
    }, 750);
  });
  button.addEventListener('pointermove', (event) => {
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 14) stop();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'])
    button.addEventListener(type, stop);
  button.onclick = () => {
    if (ignoreClick) {
      ignoreClick = false;
      return;
    }
    if (!form.reportValidity()) return;
    if (Date.now() < until) {
      confirm();
      return;
    }
    until = Date.now() + 6500;
    hint.textContent = 'Clique mais uma vez para confirmar ou segure o botão.';
  };
}

export function mountBoardGestures(board, actions) {
  let start,
    blockedUntil = 0;
  function reset() {
    if (start?.scroller?.isConnected) start.scroller.style.removeProperty('--board-shift');
    start = null;
  }
  function reveal(card) {
    board.querySelector('[data-swipe-actions]')?.remove();
    const orderId = card.dataset.order;
    const menu = document.createElement('div');
    menu.className = 'swipe-actions';
    menu.dataset.swipeActions = '';
    const create = (label, action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = label;
      button.onclick = () => {
        menu.remove();
        action();
      };
      menu.append(button);
    };
    create('Abrir pedido', () => actions.open(orderId));
    if (actions.selectable(orderId)) create('Selecionar', () => actions.select(orderId));
    create('Fechar ações', () => card.focus());
    card.after(menu);
  }
  board.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || !event.isPrimary) return;
    const card = event.target.closest('[data-order]');
    const scroller = event.target.closest('.kanban');
    start = { x: event.clientX, y: event.clientY, card, scroller };
  });
  board.addEventListener('pointermove', (event) => {
    if (!start || event.pointerType !== 'touch') return;
    const dx = event.clientX - start.x,
      dy = event.clientY - start.y;
    if (reduce.matches || !start.scroller || start.card || Math.abs(dx) < Math.abs(dy)) return;
    const atLeft = start.scroller.scrollLeft <= 0 && dx > 0;
    const atRight =
      start.scroller.scrollLeft + start.scroller.clientWidth >= start.scroller.scrollWidth - 2 &&
      dx < 0;
    if (atLeft || atRight)
      start.scroller.style.setProperty(
        '--board-shift',
        Math.max(-22, Math.min(22, dx * 0.25)) + 'px',
      );
  });
  board.addEventListener('pointerup', (event) => {
    if (!start || event.pointerType !== 'touch') return;
    const { card, x, y } = start;
    const dx = event.clientX - x,
      dy = event.clientY - y;
    reset();
    if (card?.isConnected && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      blockedUntil = Date.now() + 400;
      reveal(card);
    }
  });
  for (const type of ['pointercancel', 'pointerleave']) board.addEventListener(type, reset);
  board.addEventListener(
    'click',
    (event) => {
      if (event.target.closest('[data-order]') && Date.now() < blockedUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
  );
  // A borda do quadro continua elástica quando o navegador assume a rolagem por toque.
  let edge;
  board.addEventListener(
    'touchstart',
    (event) => {
      const scroller = event.target.closest('.kanban');
      const touch = event.touches[0];
      edge =
        !reduce.matches && scroller && touch && !event.target.closest('[data-order]')
          ? { scroller, x: touch.clientX, y: touch.clientY }
          : null;
    },
    { passive: true },
  );
  board.addEventListener(
    'touchmove',
    (event) => {
      if (!edge || !event.touches[0]) return;
      const touch = event.touches[0],
        dx = touch.clientX - edge.x,
        dy = touch.clientY - edge.y;
      if (Math.abs(dx) < Math.abs(dy)) return;
      const box = edge.scroller;
      if (
        (dx > 0 && box.scrollLeft <= 0) ||
        (dx < 0 && box.scrollLeft + box.clientWidth >= box.scrollWidth - 2)
      ) {
        box.style.setProperty('--board-shift', Math.max(-22, Math.min(22, dx * 0.22)) + 'px');
      }
    },
    { passive: true },
  );
  for (const type of ['touchend', 'touchcancel'])
    board.addEventListener(
      type,
      () => {
        edge?.scroller.style.removeProperty('--board-shift');
        edge = null;
      },
      { passive: true },
    );
}
