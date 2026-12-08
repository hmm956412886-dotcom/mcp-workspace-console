(() => {
  const byId = (id) => document.getElementById(id);
  const get = (id) => {
    const node = byId(id);
    if (!node) throw new Error(`Workbench layout: missing #${id}`);
    return node;
  };
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const home = get('desktopHome');
  const setup = get('desktopSetup');
  const nav = get('desktopHomeBtn').parentElement;
  const top = get('pageTitle').closest('.top');
  const status = get('stLocal').closest('.card');
  const audit = get('auditBody').closest('.card');
  const connection = get('connectHeading').closest('.card');
  const permissions = get('permissionMode').closest('.card');
  const advanced = get('publicOrigin').closest('.card');
  const originalGrid = connection.parentElement;
  const banner = get('banner');
  const homeButton = get('desktopHomeBtn');
  const setupButton = get('desktopSetupBtn');
  const brand = home.querySelector('.brandbar');
  const toolbar = top.querySelector('.actions');

  // Move existing nodes so the upstream listeners, state, and API calls stay attached.
  const work = make('main', 'board-work');
  const inspector = make('aside', 'board-inspector');
  inspector.setAttribute('aria-label', '连接状态');
  const grid = make('div', 'board-columns');
  const activity = make('section', 'board-page');
  const settings = make('section', 'board-page');
  const access = make('section', 'board-page');
  const serviceMenu = make('details', 'board-service');
  const menu = make('div', 'board-service-menu');
  serviceMenu.append(make('summary', '', '服务操作'), menu);
  menu.append(get('restartBtn'), get('shutdownBtn'));
  for (const button of menu.querySelectorAll('button')) {
    button.addEventListener('click', () => { serviceMenu.open = false; });
  }
  toolbar.append(serviceMenu);
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', '服务与设置操作');
  get('pageTitle').setAttribute('tabindex', '-1');
  status.querySelector('h2').textContent = '连接状态';
  const auditHeading = audit.querySelector('h2');
  auditHeading.textContent = '操作记录';
  auditHeading.after(make('p', 'board-caption', '最近 30 条 · 每 5 秒刷新'));
  const auditTable = audit.querySelector('table');
  const tableScroll = make('div', 'board-table-scroll');
  auditTable.before(tableScroll);
  tableScroll.append(auditTable);
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.setAttribute('aria-atomic', 'true');

  const steps = status.querySelector('.steps-bar');
  const guide = make('details', 'board-guide');
  guide.append(make('summary', '', '首次连接步骤'), steps);
  access.append(connection, advanced, guide);
  activity.append(audit, get('proPromptsCard'), get('proSnapshotsCard'), get('proMemoryCard'));
  settings.append(permissions);
  work.append(activity, access, settings);
  inspector.append(status);
  grid.append(work, inspector);
  home.append(top, banner, grid);
  if (!originalGrid.children.length) originalGrid.remove();
  brand.querySelector('small').textContent = '本地工作台';
  nav.prepend(brand);
  homeButton.textContent = '操作记录';
  const addNav = (name) => {
    const button = make('button', '', name);
    button.type = 'button';
    setupButton.before(button);
    return button;
  };
  const accessButton = addNav('连接网页 AI');
  const permissionsButton = addNav('工作区与权限');
  const pages = [[homeButton, activity], [accessButton, access], [permissionsButton, settings]];
  let selected = activity;
  let returningHome = false;
  function updateNav() {
    for (const [button, page] of pages) {
      page.hidden = selected !== page;
      if (!setup.hidden || page !== selected) button.removeAttribute('aria-current');
      else button.setAttribute('aria-current', 'page');
    }
  }
  function select(page) {
    selected = page;
    if (home.hidden) {
      returningHome = true;
      try { homeButton.click(); }
      finally { returningHome = false; }
    }
    updateNav();
    home.closest('.desktop-view').scrollTop = 0;
  }
  homeButton.addEventListener('click', () => {
    if (!returningHome) select(activity);
  });
  accessButton.addEventListener('click', () => select(access));
  permissionsButton.addEventListener('click', () => select(settings));
  new MutationObserver(updateNav).observe(setup, { attributes: true, attributeFilter: ['hidden'] });
  updateNav();
  document.body.classList.add('bridge-board');
})();
