const state = {
  items: [],
  filter: 'all',
  loadingRecipe: false
};

const itemsListEl = document.getElementById('itemsList');
const summaryTextEl = document.getElementById('summaryText');
const cookBtn = document.getElementById('cookBtn');
const recipePanelEl = document.getElementById('recipePanel');
const refreshBtn = document.getElementById('refreshBtn');
const addItemFab = document.getElementById('addItemFab');
const itemModal = document.getElementById('itemModal');
const modalTitleEl = document.getElementById('modalTitle');
const itemForm = document.getElementById('itemForm');
const itemIdInput = document.getElementById('itemIdInput');
const nameInput = document.getElementById('nameInput');
const quantityInput = document.getElementById('quantityInput');
const expiryInput = document.getElementById('expiryInput');
const formErrorEl = document.getElementById('formError');
const closeModalBtn = document.getElementById('closeModalBtn');
const cancelModalBtn = document.getElementById('cancelModalBtn');
const saveItemBtn = document.getElementById('saveItemBtn');

function getLocalDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDaysUntilExpiry(expiryDateStr) {
  const [y, m, d] = expiryDateStr.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86400000);
}

function getExpiryMeta(expiryDateStr) {
  const days = getDaysUntilExpiry(expiryDateStr);
  if (days < 0) {
    const ago = Math.abs(days);
    return {
      statusClass: 'status-expired',
      label: ago === 1 ? 'Expired yesterday' : `Expired ${ago} days ago`,
      days
    };
  }
  if (days === 0) {
    return { statusClass: 'status-soon', label: 'Expires today', days };
  }
  if (days === 1) {
    return { statusClass: 'status-soon', label: 'Expires tomorrow', days };
  }
  if (days === 2) {
    return { statusClass: 'status-soon', label: 'Expires in 2 days', days };
  }
  return { statusClass: 'status-fresh', label: `In ${days} days`, days };
}

function placeLabel(place) {
  if (place === 'fridge') return '❄️ Fridge';
  if (place === 'freezer') return '🧊 Freezer';
  return '🥫 Pantry';
}

function renderSummary() {
  const total = state.items.length;
  const expired = state.items.filter((i) => getDaysUntilExpiry(i.expiry_date) < 0).length;
  const soon = state.items.filter((i) => {
    const d = getDaysUntilExpiry(i.expiry_date);
    return d >= 0 && d <= 2;
  }).length;

  const parts = [`${total} item${total === 1 ? '' : 's'}`];
  if (expired > 0) parts.push(`${expired} expired`);
  if (soon > 0) parts.push(`${soon} expiring soon`);
  summaryTextEl.textContent = parts.join(' • ');
}

function renderItems() {
  renderSummary();
  itemsListEl.textContent = '';

  const filtered =
    state.filter === 'all'
      ? state.items
      : state.items.filter((item) => item.storage_place === state.filter);

  if (state.items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';

    const emoji = document.createElement('span');
    emoji.className = 'empty-emoji';
    emoji.textContent = '🍽️';

    const heading = document.createElement('h3');
    heading.textContent = 'Your shared kitchen is empty';

    const msg = document.createElement('p');
    msg.textContent = 'Tap "+ Add Item" below to track food in your fridge, freezer, or pantry.';

    empty.append(emoji, heading, msg);
    itemsListEl.appendChild(empty);
    return;
  }

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const msg = document.createElement('p');
    msg.textContent = `Nothing in the ${state.filter} yet.`;
    empty.appendChild(msg);
    itemsListEl.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const meta = getExpiryMeta(item.expiry_date);

    const card = document.createElement('article');
    card.className = `item-card ${meta.statusClass}`;

    const main = document.createElement('div');
    main.className = 'item-main';

    const titleRow = document.createElement('div');
    titleRow.className = 'item-title-row';

    const nameEl = document.createElement('span');
    nameEl.className = 'item-name';
    nameEl.textContent = item.name;

    const qtyEl = document.createElement('span');
    qtyEl.className = 'item-qty';
    qtyEl.textContent = `· ${item.quantity}`;

    titleRow.append(nameEl, qtyEl);

    const metaRow = document.createElement('div');
    metaRow.className = 'item-meta';

    const placeBadge = document.createElement('span');
    placeBadge.className = 'place-badge';
    placeBadge.textContent = placeLabel(item.storage_place);

    const expiryBadge = document.createElement('span');
    expiryBadge.className = 'expiry-badge';
    expiryBadge.textContent = `${meta.label} (${item.expiry_date})`;

    metaRow.append(placeBadge, expiryBadge);
    main.append(titleRow, metaRow);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn-small';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => openModalForEdit(item));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-small delete';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => handleDeleteItem(item));

    actions.append(editBtn, delBtn);
    card.append(main, actions);
    itemsListEl.appendChild(card);
  }
}

function showRecipeMessage(title, bodyText) {
  recipePanelEl.textContent = '';
  recipePanelEl.classList.remove('hidden');

  const header = document.createElement('div');
  header.className = 'recipe-header';

  const h2 = document.createElement('h2');
  h2.textContent = title;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Close recipe');
  closeBtn.addEventListener('click', () => recipePanelEl.classList.add('hidden'));

  header.append(h2, closeBtn);

  const p = document.createElement('p');
  p.textContent = bodyText;

  recipePanelEl.append(header, p);
}

function renderRecipe(payload) {
  recipePanelEl.textContent = '';
  recipePanelEl.classList.remove('hidden');

  const header = document.createElement('div');
  header.className = 'recipe-header';

  const h2 = document.createElement('h2');
  h2.textContent = payload.recipe.title;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.textContent = '✕';
  closeBtn.setAttribute('aria-label', 'Close recipe');
  closeBtn.addEventListener('click', () => recipePanelEl.classList.add('hidden'));

  header.append(h2, closeBtn);
  recipePanelEl.appendChild(header);

  if (payload.allExpiredWarning) {
    const warn = document.createElement('div');
    warn.className = 'recipe-warning';
    warn.textContent = 'All items on your list are past their expiry date — please smell/check freshness before cooking.';
    recipePanelEl.appendChild(warn);
  }

  if (Array.isArray(payload.usedItems) && payload.usedItems.length > 0) {
    const tags = document.createElement('div');
    tags.className = 'recipe-tags';
    for (const u of payload.usedItems) {
      const tag = document.createElement('span');
      tag.className = 'recipe-tag';
      tag.textContent = `Rescuing: ${u.name}`;
      tags.appendChild(tag);
    }
    recipePanelEl.appendChild(tags);
  }

  const ingHeading = document.createElement('h3');
  ingHeading.className = 'recipe-section-title';
  ingHeading.textContent = 'Ingredients';

  const ingList = document.createElement('ul');
  ingList.className = 'recipe-list';
  for (const ing of payload.recipe.ingredients) {
    const li = document.createElement('li');
    li.textContent = ing;
    ingList.appendChild(li);
  }

  const stepsHeading = document.createElement('h3');
  stepsHeading.className = 'recipe-section-title';
  stepsHeading.textContent = 'Steps';

  const stepsList = document.createElement('ol');
  stepsList.className = 'recipe-list';
  for (const step of payload.recipe.steps) {
    const li = document.createElement('li');
    li.textContent = step;
    stepsList.appendChild(li);
  }

  recipePanelEl.append(ingHeading, ingList, stepsHeading, stepsList);
}

async function fetchItems() {
  const res = await fetch('/api/items');
  if (!res.ok) throw new Error('Failed to load items.');
  const data = await res.json();
  state.items = data.items || [];
  renderItems();
}

function openModalForAdd() {
  modalTitleEl.textContent = 'Add Kitchen Item';
  itemIdInput.value = '';
  nameInput.value = '';
  quantityInput.value = '';
  expiryInput.value = getLocalDateString();
  document.querySelector('input[name="storage_place"][value="fridge"]').checked = true;
  formErrorEl.classList.add('hidden');
  itemModal.classList.remove('hidden');
  nameInput.focus();
}

function openModalForEdit(item) {
  modalTitleEl.textContent = 'Edit Item';
  itemIdInput.value = String(item.id);
  nameInput.value = item.name;
  quantityInput.value = item.quantity;
  expiryInput.value = item.expiry_date;
  const radio = document.querySelector(`input[name="storage_place"][value="${item.storage_place}"]`);
  if (radio) radio.checked = true;
  formErrorEl.classList.add('hidden');
  itemModal.classList.remove('hidden');
  nameInput.focus();
}

function closeModal() {
  itemModal.classList.add('hidden');
}

async function handleDeleteItem(item) {
  if (!window.confirm(`Remove "${item.name}" from the shared kitchen?`)) return;
  try {
    const res = await fetch(`/api/items/${item.id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Delete failed');
    await fetchItems();
  } catch {
    alert('Could not delete item. Please try again.');
  }
}

itemForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  formErrorEl.classList.add('hidden');

  const id = itemIdInput.value.trim();
  const payload = {
    name: nameInput.value.trim(),
    quantity: quantityInput.value.trim(),
    storage_place: document.querySelector('input[name="storage_place"]:checked')?.value || 'fridge',
    expiry_date: expiryInput.value
  };

  if (!payload.name || !payload.quantity || !payload.expiry_date) {
    formErrorEl.textContent = 'Please fill in name, quantity, and expiry date.';
    formErrorEl.classList.remove('hidden');
    return;
  }

  saveItemBtn.disabled = true;
  saveItemBtn.textContent = 'Saving...';

  try {
    const res = await fetch(id ? `/api/items/${id}` : '/api/items', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      formErrorEl.textContent = data.error || 'Could not save item.';
      formErrorEl.classList.remove('hidden');
      return;
    }
    closeModal();
    await fetchItems();
  } catch {
    formErrorEl.textContent = 'Network error. Please try again.';
    formErrorEl.classList.remove('hidden');
  } finally {
    saveItemBtn.disabled = false;
    saveItemBtn.textContent = 'Save Item';
  }
});

cookBtn.addEventListener('click', async () => {
  if (state.loadingRecipe) return;

  if (state.items.length === 0) {
    showRecipeMessage(
      'Nothing to cook yet!',
      'Your shared kitchen list is empty. Add a few items first and tap this button again for a recipe.'
    );
    return;
  }

  state.loadingRecipe = true;
  cookBtn.disabled = true;
  const labelSpan = cookBtn.querySelector('.cook-btn-text');
  labelSpan.textContent = 'Finding a recipe...';

  try {
    const res = await fetch('/api/rescue-recipe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ localDate: getLocalDateString() })
    });
    const data = await res.json();
    if (!res.ok) {
      showRecipeMessage('Recipe unavailable', data.error || 'Something went wrong.');
      return;
    }
    if (data.empty) {
      showRecipeMessage('Nothing to cook yet!', data.message);
      return;
    }
    renderRecipe(data);
  } catch {
    showRecipeMessage('Connection issue', 'Could not reach the server. Please check your connection and try again.');
  } finally {
    state.loadingRecipe = false;
    cookBtn.disabled = false;
    labelSpan.textContent = 'What should we cook?';
  }
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    state.filter = chip.dataset.filter;
    renderItems();
  });
});

refreshBtn.addEventListener('click', () => fetchItems().catch(() => {}));
addItemFab.addEventListener('click', openModalForAdd);
closeModalBtn.addEventListener('click', closeModal);
cancelModalBtn.addEventListener('click', closeModal);
itemModal.addEventListener('click', (e) => {
  if (e.target === itemModal) closeModal();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    fetchItems().catch(() => {});
  }
});

fetchItems().catch(() => {
  itemsListEl.textContent = 'Could not load kitchen items. Pull to refresh.';
});
