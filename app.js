// Mumbai State of Walking: app code (loaded by index.html)
// =======================================================================
// 1. DEFENSIVE DOM, HTML ESCAPING & SAFE RUNTIME HELPERS
// =======================================================================
function byId(id) {
  if (!id || typeof document === 'undefined') return null;
  return document.getElementById(id) || null;
}

function setElText(elOrId, text) {
  const el = typeof elOrId === 'string' ? byId(elOrId) : elOrId;
  if (el) el.textContent = text == null ? '' : String(text);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function syncOverlayBackdropLock() {
  try {
    const weightsOpen = !byId('weights-info-panel')?.classList.contains('hidden');
    const confirmOpen = !byId('confirm-action-modal')?.classList.contains('hidden')
      || !byId('flag-modal')?.classList.contains('hidden')
      || !byId('welcome-modal')?.classList.contains('hidden');
    if (document.body) {
      document.body.classList.toggle('info-overlay-active', Boolean(weightsOpen || confirmOpen));
    }
  } catch (err) {
    console.warn('syncOverlayBackdropLock error:', err);
  }
}

function surfaceRuntimeError(contextLabel, err) {
  console.error(`[${contextLabel}]`, err);
  const friendly = `${contextLabel}: ${err?.message || 'Unexpected error occurred.'}`;
  try {
    if (appMode === 'dashboard') {
      showToast(friendly, 'warn');
    } else {
      showBanner(friendly, 'warn', 6000);
    }
  } catch (_) {}
}

// =======================================================================
// 2. SUPABASE CONFIGURATION, SESSION ANONYMOUS NAME & AUTH STATE
// =======================================================================
const SUPABASE_URL = 'https://mqnvywdmmgcgphtautur.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_t4pgl5-Yiom3KE3oB2v0Cw_A9ImXn8L';

// Ola Maps (address search and walking routes on Submit rating). Paste the key from
// maps.olakrutrim.com here. Leave it empty to use OpenStreetMap (Nominatim + OSRM) instead.
// The key is visible to anyone, like the Supabase key above, so limit it to this site's
// address in the Ola Maps dashboard if that option is offered.
const OLA_MAPS_API_KEY = 'dNHnBoLVID6a4eMe1z36wv1xOoxRohqz0BFR73kQ';

const DOCS_ANON_ANIMALS = [
  'Aardvark', 'Axolotl', 'Binturong', 'Capybara', 'Cheetah', 'Chinchilla',
  'Fennec Fox', 'Flamingo', 'Hedgehog', 'Heron', 'Iguana', 'Jackal',
  'Kangaroo', 'Koala', 'Lemur', 'Lynx', 'Manatee', 'Meerkat',
  'Mongoose', 'Narwhal', 'Ocelot', 'Okapi', 'Pangolin', 'Pelican',
  'Platypus', 'Quokka', 'Red Panda', 'Raccoon', 'Seahorse', 'Sunbird',
  'Tapir', 'Toucan', 'Wombat'
];

function generateSessionAnonymousName() {
  try {
    const animal = DOCS_ANON_ANIMALS[Math.floor(Math.random() * DOCS_ANON_ANIMALS.length)] || 'Walker';
    return `Anonymous ${animal}`;
  } catch (_) {
    return 'Anonymous Walker';
  }
}

let sessionAnonymousReviewerName = generateSessionAnonymousName();

function getEffectiveReviewerName(rawVal) {
  const trimmed = String(rawVal ?? '').trim();
  return trimmed || sessionAnonymousReviewerName;
}

let supabaseSyncState = {
  status: 'checking',
  message: 'Checking connection...'
};

function updateSupabaseStatusDisplay(status) {
  try {
    const normalized = status === 'connected' ? 'connected' : (status === 'error' ? 'error' : 'checking');
    const displayText = normalized === 'connected'
      ? 'Connected'
      : (normalized === 'error' ? 'Disconnected' : 'Checking connection...');
    supabaseSyncState = { status: normalized, message: displayText };

    document.querySelectorAll('[data-supabase-status-dot]').forEach(dot => {
      dot.className = 'w-2 h-2 rounded-full shrink-0 ';
      if (normalized === 'connected') dot.className += 'bg-emerald-500';
      else if (normalized === 'error') dot.className += 'bg-amber-500';
      else dot.className += 'bg-amber-400';
    });

    document.querySelectorAll('[data-supabase-status-label]').forEach(el => {
      el.textContent = displayText;
    });
  } catch (err) {
    console.warn('updateSupabaseStatusDisplay guard:', err);
  }
}

function hasValidSupabaseConfig() {
  const cleanUrl = String(SUPABASE_URL || '').trim();
  const cleanKey = String(SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!cleanUrl || !cleanKey) return false;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(cleanUrl)) return false;
  return true;
}

let supabaseClient = null;
function initSupabaseClient() {
  try {
    if (window.supabase && typeof window.supabase.createClient === 'function' && hasValidSupabaseConfig()) {
      supabaseClient = window.supabase.createClient(
        SUPABASE_URL.trim().replace(/\/+$/, ''),
        SUPABASE_PUBLISHABLE_KEY.trim()
      );
    }
  } catch (initErr) {
    console.warn('Supabase client init error:', initErr);
    supabaseClient = null;
  }
  return supabaseClient;
}
initSupabaseClient();

function isSupabaseReady() {
  return Boolean(supabaseClient);
}

let currentAuthSession = null;

// ---- Unsaved-changes guard for the Submit rating / Edit form ----
let trackedAuditSession = null;
let auditFormDirty = false;

function markAuditFormDirty() {
  if (currentSession && trackedAuditSession === currentSession) auditFormDirty = true;
}

function hasUnsavedAuditChanges() {
  if (typeof rateKind !== 'undefined' && rateKind === 'junction') return appMode === 'audit' && currentView === 'audit' && jnDirty && !jnSubmitting;
  return appMode === 'audit' && currentView === 'audit' && auditFormDirty &&
    !isSubmittingAudit && trackedAuditSession === currentSession;
}

// Runs `action` straight away, or after the user confirms discarding unsaved form changes.
function guardLeaveAuditForm(action, applies) {
  if (applies === false || !hasUnsavedAuditChanges()) {
    action();
    return;
  }
  requestUserConfirmation(
    'Discard unsaved changes?',
    'You have unsaved changes in this form. If you leave now they will be lost.',
    { confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' }
  ).then(ok => {
    if (ok) {
      auditFormDirty = false;
      if (typeof jnDirty !== 'undefined' && jnDirty) { jnDirty = false; junctionSession = null; }
      action();
    }
  });
}

window.addEventListener('beforeunload', (e) => {
  if (hasUnsavedAuditChanges()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---- Accounts & roles ----
// Anyone can submit (signed in or not). Signed-in users get a contributions dashboard.
// Only users whose profiles.role is 'admin' can edit, delete or jump to entries.
// The role is enforced by Supabase row-level security (see supabase-setup.sql); the UI only mirrors it.
let currentUserProfile = null;      // { id, username, display_name, role }
let profileLoadState = 'idle';      // idle | loading | ok | missing-table | error
let passwordRecoveryMode = false;

function isSignedIn() {
  return Boolean(currentAuthSession && currentAuthSession.user);
}

// ---- Language preference, kept with the account (in its sign-in details) ----
function accountLangPref() {
  return isSignedIn() ? (currentAuthSession.user.user_metadata?.lang || null) : null;
}
let lastAppliedLangUser = null;
function applyAccountLang() {
  const uid = currentUserId(), want = accountLangPref();
  if (!uid || lastAppliedLangUser === uid) return;
  lastAppliedLangUser = uid;
  if (want && window.sowI18n && sowI18n.lang !== want) sowI18n.setLang(want);
  else if (!want) setTimeout(showLangPrompt, 400); // first sign-in (or older accounts): ask once
}
let langSaveTimer = null;
function saveAccountLang(lang) {
  if (!isSignedIn() || !isSupabaseReady() || !lang || accountLangPref() === lang) return;
  clearTimeout(langSaveTimer);
  langSaveTimer = setTimeout(async () => {
    try {
      const { data } = await supabaseClient.auth.updateUser({ data: { lang } });
      if (data?.user && currentAuthSession) currentAuthSession.user = data.user;
    } catch (_) {}
  }, 600);
}
window.addEventListener('sow:lang', e => { if (lastAppliedLangUser && lastAppliedLangUser === currentUserId()) saveAccountLang(e.detail); });

function currentUserId() {
  return isSignedIn() ? String(currentAuthSession.user.id) : null;
}

function isAdminUser() {
  return isSignedIn() && currentUserProfile?.role === 'admin' && currentUserProfile?.id === currentUserId();
}

// Moderators can edit any rating and handle flags, but cannot delete, merge roads or change roles.
function isModeratorUser() {
  return isSignedIn() && currentUserProfile?.role === 'moderator' && currentUserProfile?.id === currentUserId();
}

// Admins and moderators: may edit ratings and work through the flag queue
function canModerate() {
  return isAdminUser() || isModeratorUser();
}

function roleLabel(role) {
  return role === 'admin' ? 'Admin' : role === 'moderator' ? 'Moderator' : 'Contributor';
}

// Kept for older call sites: "authorized" now means "can manage entries" (admin).
function isAuthorizedUser() {
  return isAdminUser();
}

function currentUserDisplayName() {
  if (!isSignedIn()) return '';
  const u = currentAuthSession.user;
  const fromProfile = String(currentUserProfile?.username || currentUserProfile?.display_name || '').trim();
  const fromMeta = String(u.user_metadata?.full_name || u.user_metadata?.name || '').trim();
  const fromEmail = String(u.email || '').split('@')[0];
  return fromProfile || fromMeta || fromEmail || 'Contributor';
}

async function loadCurrentUserProfile() {
  if (!isSupabaseReady() || !isSignedIn()) {
    currentUserProfile = null;
    profileLoadState = 'idle';
    return null;
  }
  const uid = currentUserId();
  if (currentUserProfile?.id === uid && profileLoadState === 'ok') return currentUserProfile;
  profileLoadState = 'loading';
  try {
    let { data, error } = await supabaseClient
      .from('profiles')
      .select('id, username, display_name, role, show_on_leaderboard')
      .eq('id', uid)
      .maybeSingle();
    if (error && /show_on_leaderboard/i.test(String(error.message || ''))) {
      // Database not updated for the leaderboard setting yet
      ({ data, error } = await supabaseClient
        .from('profiles')
        .select('id, username, display_name, role')
        .eq('id', uid)
        .maybeSingle());
    }
    if (error && /username/i.test(String(error.message || ''))) {
      // Older database without the username column: load what is there
      ({ data, error } = await supabaseClient
        .from('profiles')
        .select('id, display_name, role')
        .eq('id', uid)
        .maybeSingle());
    }
    if (error) {
      profileLoadState = /does not exist|schema cache|relation/i.test(String(error.message || '')) ? 'missing-table' : 'error';
      currentUserProfile = { id: uid, display_name: '', role: 'contributor' };
      return currentUserProfile;
    }
    currentUserProfile = data
      ? { id: uid, username: data.username || '', display_name: data.display_name || '', role: ['admin', 'moderator'].includes(data.role) ? data.role : 'contributor', showOnLeaderboard: data.show_on_leaderboard !== false }
      : { id: uid, display_name: '', role: 'contributor' };
    profileLoadState = 'ok';
    return currentUserProfile;
  } catch (_) {
    profileLoadState = 'error';
    currentUserProfile = { id: uid, display_name: '', role: 'contributor' };
    return currentUserProfile;
  }
}

async function verifyActiveAuthSession() {
  if (!isSupabaseReady()) {
    currentAuthSession = null;
    currentUserProfile = null;
    renderAuthUiState();
    return null;
  }
  try {
    const { data, error } = await withTimeout(supabaseClient.auth.getSession(), 10000, 'Checking sign-in');
    if (error) {
      currentAuthSession = null;
      currentUserProfile = null;
      renderAuthUiState();
      return null;
    }
    currentAuthSession = data?.session || null;
    await loadCurrentUserProfile();
    renderAuthUiState();
    return currentAuthSession;
  } catch (_) {
    currentAuthSession = null;
    currentUserProfile = null;
    renderAuthUiState();
    return null;
  }
}

// Returns the session only when the signed-in user is an admin.
async function verifyAdminSession(actionLabel) {
  const session = await verifyActiveAuthSession();
  if (session && session.user && isAdminUser()) return session;
  const msg = session && session.user
    ? `Only admins can ${actionLabel}. Ask an admin to grant you access.`
    : `Sign in with an admin account to ${actionLabel}.`;
  if (appMode === 'dashboard') showToast(msg, 'warn');
  else showBanner(msg, 'warn', 5000);
  return null;
}

// Returns the session when the signed-in user is an admin or a moderator (editing, flags).
async function verifyEditorSession(actionLabel) {
  const session = await verifyActiveAuthSession();
  if (session && session.user && canModerate()) return session;
  const msg = session && session.user
    ? `Only admins and moderators can ${actionLabel}. Ask an admin to grant you access.`
    : `Sign in with an admin or moderator account to ${actionLabel}.`;
  if (appMode === 'dashboard') showToast(msg, 'warn');
  else showBanner(msg, 'warn', 5000);
  return null;
}

function getAuthRedirectUrl() {
  try {
    return `${window.location.origin}${window.location.pathname}`;
  } catch (_) {
    return undefined;
  }
}

// ---- Usernames: 3-20 characters, lowercase letters, numbers and underscores; unique (enforced by the database) ----
const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;

function normalizeUsername(raw) {
  return String(raw || '').trim().replace(/^@/, '').toLowerCase();
}

function usernameProblem(name) {
  if (!name) return 'Choose a username.';
  if (name.length < 3) return 'Use at least 3 characters.';
  if (name.length > 20) return 'Use 20 characters or fewer.';
  if (!USERNAME_PATTERN.test(name)) return 'Use only letters, numbers and underscores.';
  if (findProfanity(name.replace(/_/g, ' ')) || findProfanity(name)) return 'Please choose a username without offensive words.';
  return '';
}

// Returns true / false, or null when the check could not be made.
async function isUsernameAvailable(name) {
  if (!isSupabaseReady()) return null;
  try {
    const { data, error } = await supabaseClient.rpc('username_available', { name });
    if (error) return null;
    return Boolean(data);
  } catch (_) {
    return null;
  }
}

// Rating forms: the "Your name" box can't be someone else's username. Returns the clashing
// username, or null when the name is fine (free, not username-shaped, or the rater's own).
async function reviewerNameClash(raw) {
  const name = normalizeUsername(raw);
  if (!name || !USERNAME_PATTERN.test(name)) return null;
  if (isSignedIn()) {
    const mine = [currentUserProfile?.username, currentUserProfile?.display_name, currentUserDisplayName()].map(normalizeUsername);
    if (mine.includes(name)) return null;
  }
  return (await isUsernameAvailable(name)) === false ? name : null;
}

function reviewerClashMessage(name) {
  return isSignedIn()
    ? `@${name} belongs to another account. Use your own name, or leave the box empty to use @${normalizeUsername(currentUserProfile?.username) || 'your username'}.`
    : `@${name} belongs to a registered account. Sign in if it's yours, or use a different name.`;
}

let reviewerHintTimer = null, reviewerHintSeq = 0;
// Live hint under a rating form's name box
function checkReviewerNameHint(inputEl, hintId) {
  const hint = byId(hintId);
  if (!hint || !inputEl) return;
  clearTimeout(reviewerHintTimer);
  const seq = ++reviewerHintSeq;
  const raw = inputEl.value;
  if (!USERNAME_PATTERN.test(normalizeUsername(raw))) { hint.textContent = ''; hint.classList.add('hidden'); return; }
  reviewerHintTimer = setTimeout(async () => {
    const clash = await reviewerNameClash(raw);
    if (seq !== reviewerHintSeq) return;
    hint.textContent = clash ? reviewerClashMessage(clash) : '';
    hint.classList.toggle('hidden', !clash);
  }, 400);
}

let usernameCheckTimer = null;
let usernameCheckSeq = 0;
// Live "available / taken" hint under a username box.
function onUsernameInput(inputEl, hintId, currentName) {
  const hint = byId(hintId);
  if (!hint || !inputEl) return;
  const name = normalizeUsername(inputEl.value);
  clearTimeout(usernameCheckTimer);
  const setHint = (text, tone) => {
    hint.textContent = text;
    hint.className = tone === 'ok'
      ? 'mt-1 text-[11px] font-semibold text-emerald-700'
      : (tone === 'bad' ? 'mt-1 text-[11px] font-semibold text-rose-700' : 'mt-1 text-[11px] text-audit-muted');
  };
  const problem = usernameProblem(name);
  if (problem) { setHint(problem, name ? 'bad' : 'muted'); return; }
  if (currentName && name === currentName) { setHint('This is your current username.', 'muted'); return; }
  setHint('Checking…', 'muted');
  const seq = ++usernameCheckSeq;
  usernameCheckTimer = setTimeout(async () => {
    const free = await isUsernameAvailable(name);
    if (seq !== usernameCheckSeq) return;
    if (free === true) setHint(`@${name} is available.`, 'ok');
    else if (free === false) setHint(`@${name} is taken. Try another.`, 'bad');
    else setHint('Could not check right now; we will check when you save.', 'muted');
  }, 350);
}

async function signUpWithEmail(username, email, password, lang) {
  const name = normalizeUsername(username);
  const problem = usernameProblem(name);
  if (problem) {
    showBanner(problem, 'warn', 4000);
    return false;
  }
  if (!isSupabaseReady()) {
    showBanner('Sign-up is unavailable because the database is not connected.', 'warn', 5000);
    return false;
  }
  if (!email || !password) {
    showBanner('Please enter an email and a password.', 'warn', 4000);
    return false;
  }
  if (password.length < 8) {
    showBanner('Please use a password of at least 8 characters.', 'warn', 4000);
    return false;
  }
  const free = await isUsernameAvailable(name);
  if (free === false) {
    showBanner(`The username @${name} is taken. Please choose another.`, 'warn', 5000);
    return false;
  }
  if (free === null) {
    showBanner("We couldn't check whether that username is free. Please try again in a moment.", 'warn', 5000);
    return false;
  }
  try {
    const { data, error } = await supabaseClient.auth.signUp({
      email,
      password,
      options: {
        // The database turns this into the profile's username (see supabase-setup.sql)
        data: { username: name, full_name: name, ...(lang ? { lang } : {}) },
        emailRedirectTo: getAuthRedirectUrl()
      }
    });
    if (error) {
      showBanner(`Could not create the account: ${error.message}`, 'warn', 6000);
      return false;
    }
    if (data?.session) {
      currentAuthSession = data.session;
      await loadCurrentUserProfile();
      renderAuthUiState();
      const got = normalizeUsername(currentUserProfile?.username);
      if (got && got !== name) {
        // Someone took the name in the meantime: the database picked the nearest free one
        showBanner(`@${name} was just taken, so your username is @${got}. You can change it on your account page.`, 'warn', 9000);
      } else {
        showBanner('Account created. Your audits will now count toward your dashboard.', 'success', 5000);
      }
    } else {
      // Email confirmation is on: show a "check your inbox" screen until they confirm
      pendingConfirmEmail = email;
    }
    return true;
  } catch (err) {
    showBanner(`Could not create the account: ${err?.message || err}`, 'warn', 6000);
    return false;
  }
}

// Sign-up waiting for the person to click the link in their email
let pendingConfirmEmail = '';
let resendCooldownUntil = 0;

async function resendConfirmationEmail() {
  const email = pendingConfirmEmail || String(byId('acct-email')?.value || '').trim();
  if (!email || !isSupabaseReady()) return;
  const wait = Math.ceil((resendCooldownUntil - Date.now()) / 1000);
  if (wait > 0) { showBanner(`Please wait ${wait} seconds before sending another email.`, 'info', 3500); return; }
  const btn = byId('acct-resend-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  try {
    const { error } = await supabaseClient.auth.resend({ type: 'signup', email, options: { emailRedirectTo: getAuthRedirectUrl() } });
    if (error) showBanner(`Could not send the email: ${error.message}`, 'warn', 6000);
    else { resendCooldownUntil = Date.now() + 60000; showBanner(`A new confirmation link is on its way to ${email}.`, 'success', 6000); }
  } catch (err) {
    showBanner(`Could not send the email: ${err?.message || err}`, 'warn', 6000);
  }
  if (btn) { btn.disabled = false; btn.textContent = 'Send the email again'; }
}

function clearPendingConfirmation(goTo = 'signin') {
  pendingConfirmEmail = '';
  accountAuthTab = goTo === 'signup' ? 'signup' : 'signin';
  renderAccountView();
}

function pendingConfirmationHtml() {
  const email = escapeHtml(pendingConfirmEmail);
  return `
    <div class="max-w-xl mx-auto bg-white rounded-2xl border border-audit-line shadow-xs p-6 sm:p-8 text-center space-y-4" role="status">
      <div class="mx-auto w-14 h-14 rounded-2xl bg-audit-accent text-audit-ink flex items-center justify-center" aria-hidden="true">
        <svg class="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="M3 7l9 6 9-6"></path></svg>
      </div>
      <div class="space-y-1.5">
        <h3 class="text-lg sm:text-xl font-extrabold text-audit-ink">Check your email to finish signing up</h3>
        <p class="text-sm text-audit-slate">We sent a link to <strong class="text-audit-ink">${email}</strong>. Open it and press the button to confirm your account. You'll come back here signed in.</p>
      </div>
      <ul class="text-left text-xs text-audit-slate bg-gray-50 rounded-xl px-4 py-3 space-y-1">
        <li>• It can take a minute or two to arrive.</li>
        <li>• Not there? Look in Spam, Promotions or Updates.</li>
        <li>• Until you confirm, you can't sign in, but you can still rate roads anonymously.</li>
      </ul>
      <div class="flex flex-col sm:flex-row gap-2 justify-center">
        <button id="acct-resend-btn" type="button" onclick="resendConfirmationEmail()" class="px-4 py-2.5 rounded-xl text-sm font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Send the email again</button>
        <button type="button" onclick="clearPendingConfirmation('signin')" class="px-4 py-2.5 rounded-xl text-sm font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">I've confirmed, sign in</button>
      </div>
      <button type="button" onclick="clearPendingConfirmation('signup')" class="text-xs font-bold text-audit-slate underline">Wrong email? Start again</button>
    </div>`;
}

async function sendPasswordReset(email) {
  if (!isSupabaseReady()) return;
  if (!email) {
    showBanner('Type your email above first, then press "Forgot password?".', 'info', 4500);
    return;
  }
  try {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: getAuthRedirectUrl() });
    if (error) showBanner(`Could not send the reset email: ${error.message}`, 'warn', 6000);
    else showBanner(`If ${email} has an account, a password reset link is on its way.`, 'success', 7000);
  } catch (err) {
    showBanner(`Could not send the reset email: ${err?.message || err}`, 'warn', 6000);
  }
}

async function setNewPassword(password) {
  if (!isSupabaseReady()) return;
  if (!password || password.length < 8) {
    showBanner('Please use a password of at least 8 characters.', 'warn', 4000);
    return;
  }
  try {
    const { error } = await supabaseClient.auth.updateUser({ password });
    if (error) {
      showBanner(`Could not update the password: ${error.message}`, 'warn', 6000);
      return;
    }
    passwordRecoveryMode = false;
    showBanner('Password updated.', 'success', 4000);
    renderAccountView();
  } catch (err) {
    showBanner(`Could not update the password: ${err?.message || err}`, 'warn', 6000);
  }
}

async function signOutCurrentUser() {
  try {
    if (isSupabaseReady()) await supabaseClient.auth.signOut({ scope: 'local' });
  } catch (_) {}
  currentAuthSession = null;
  currentUserProfile = null;
  profileLoadState = 'idle';
  adminUsersState = 'idle';
  adminUsersCache = [];
  renderAuthUiState();
  showBanner('Signed out. You can keep submitting audits without an account.', 'info', 4000);
}

async function saveUsername(raw) {
  if (!isSignedIn() || !isSupabaseReady()) return;
  const name = normalizeUsername(raw);
  const problem = usernameProblem(name);
  if (problem) {
    showBanner(problem, 'warn', 4000);
    return;
  }
  if (name === normalizeUsername(currentUserProfile?.username)) {
    showBanner('That is already your username.', 'info', 3000);
    return;
  }
  try {
    const { error } = await supabaseClient.from('profiles')
      .update({ username: name, display_name: name })
      .eq('id', currentUserId());
    if (error) {
      const taken = error.code === '23505' || /duplicate|unique/i.test(String(error.message || ''));
      showBanner(taken ? `The username @${name} is taken. Please choose another.` : `Could not save the username: ${error.message}`, 'warn', 6000);
      return;
    }
    currentUserProfile = { ...(currentUserProfile || { id: currentUserId(), role: 'contributor' }), username: name, display_name: name };
    const selfRow = (adminUsersCache || []).find(u => String(u.id) === currentUserId());
    if (selfRow) { selfRow.username = name; selfRow.display_name = name; }
    renderAuthUiState();
    showBanner(`Your username is now @${name}. New audits will show it as the reviewer.`, 'success', 4500);
  } catch (err) {
    showBanner(`Could not save the username: ${err?.message || err}`, 'warn', 6000);
  }
}

function renderHeaderAccountButton() {
  const label = byId('header-account-label');
  const avatar = byId('header-account-avatar');
  const badge = byId('header-admin-badge');
  const btn = byId('header-account-btn');
  const signedIn = isSignedIn();
  const isActive = appMode === 'audit' && currentView === 'account';
  if (label) label.textContent = signedIn ? currentUserDisplayName() : 'Sign in';
  if (avatar) {
    if (signedIn) {
      avatar.title = currentUserDisplayName();
      avatar.textContent = (currentUserDisplayName().trim()[0] || 'U').toUpperCase();
      avatar.className = isActive
        ? 'w-7 h-7 rounded-full bg-audit-ink text-audit-accent flex items-center justify-center text-xs font-extrabold'
        : 'w-7 h-7 rounded-full bg-audit-accent text-audit-ink flex items-center justify-center text-xs font-extrabold';
    } else {
      avatar.innerHTML = '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"></circle><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"></path></svg>';
      avatar.className = isActive
        ? 'w-7 h-7 rounded-full bg-audit-ink/20 text-audit-ink flex items-center justify-center text-xs font-extrabold'
        : 'w-7 h-7 rounded-full bg-white/15 text-white flex items-center justify-center text-xs font-extrabold';
    }
  }
  if (badge) { badge.classList.toggle('hidden', !canModerate()); badge.textContent = isAdminUser() ? 'Admin' : 'Mod'; }
  if (btn) {
    // Signed in: just the avatar (plus Admin / Mod badge). Signed out: avatar + "Sign in".
    const pad = signedIn ? (canModerate() ? ' pr-1.5' : ' pr-1') : ' pr-1 sm:pr-3';
    btn.className = (isActive
      ? 'inline-flex items-center gap-1.5 h-9 rounded-full bg-audit-accent text-audit-ink border border-audit-accent pl-1 text-xs font-bold transition shrink-0'
      : 'inline-flex items-center gap-1.5 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 pl-1 text-white text-xs font-bold transition shrink-0') + pad;
    if (label) label.className = signedIn ? 'hidden' : 'hidden sm:inline whitespace-nowrap';
    btn.title = signedIn ? 'My contributions' : 'Sign in or create an account';
  }
}

function renderSignedInJumpToReviewSlot() {
  const slotEl = byId('signed-in-jump-to-review-slot');
  if (!slotEl) return;

  const signedIn = canModerate();
  if (!signedIn) {
    slotEl.innerHTML = '';
    slotEl.classList.add('hidden');
    return;
  }

  slotEl.classList.remove('hidden');
  slotEl.innerHTML = `
    <button id="jump-to-review-btn" type="button" onclick="jumpToReviewFromFilter(event)"
      class="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold bg-audit-ink text-audit-accent hover:bg-gray-800 transition whitespace-nowrap inline-flex items-center gap-1.5">
      <span>Jump to Review</span>
    </button>
  `;
}

function renderAuthUiState() {
  try {
    const signedIn = isSignedIn();
    const admin = canModerate();
    if (!admin && currentSession?.isEditingSavedEntry) {
      currentSession = createBlankSession();
      roadSourceMode = 'new';
      showExistingPicker = false;
      if (appMode === 'audit' && currentView === 'audit') {
        currentView = 'saved';
        syncModeAndViewVisibility();
      }
    }
    const statusEl = byId('saved-auth-status');
    const linkEl = byId('saved-auth-link');

    if (statusEl) {
      statusEl.textContent = admin
        ? (isAdminUser() ? `Signed in as ${currentUserDisplayName()} (admin). You can edit, delete and jump to entries. ` : `Signed in as ${currentUserDisplayName()} (moderator). You can edit and jump to entries; deleting is limited to admins. `)
        : (signedIn
          ? `Signed in as ${currentUserDisplayName()}. Editing is limited to admins and moderators. `
          : 'Admins: sign in to edit or delete entries. ');
    }
    if (linkEl) {
      linkEl.textContent = signedIn ? 'My account' : 'Sign in';
    }

    renderHeaderAccountButton();
    renderSignedInJumpToReviewSlot();

    if (appMode === 'audit' && currentView === 'audit') {
      renderFieldAuditView();
    }
    if (currentView === 'saved') {
      renderSavedRoadsView();
    }
    if (currentView === 'account') {
      renderAccountView();
    }
    if (appMode === 'dashboard' && selectedSegmentId) {
      const slotFilter = byId('timing-filter-select')?.value || 'all';
      renderInspectorForSegment(selectedSegmentId, slotFilter);
    }
  } catch (err) {
    surfaceRuntimeError('Auth UI State', err);
  }
}

// Older code paths asked to open the inline sign-in form; it now lives on the Account page.
function toggleSavedAuthForm(show, event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  if (show === false) return;
  switchView('account');
}

function handleAuthLinkClick(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  switchView('account');
}

async function performEmailPasswordSignIn(email, password) {
  if (!isSupabaseReady()) {
    showBanner('Sign-in is unavailable because the database is not connected.', 'warn');
    return false;
  }
  if (!email || !password) {
    showBanner('Please enter both email and password.', 'warn');
    return false;
  }

  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.code === 'email_not_confirmed' || /not confirmed/i.test(String(error.message || ''))) {
        pendingConfirmEmail = email;
        if (currentView === 'account') renderAccountView(); else switchView('account');
        showBanner('Your email address is not confirmed yet. Open the link we emailed you, or send it again.', 'warn', 7000);
        return false;
      }
      showBanner(`Sign in failed: ${error.message}`, 'warn');
      return false;
    }
    currentAuthSession = data?.session || null;
    await loadCurrentUserProfile();
    renderAuthUiState();
    await refreshFromCloud(false);
    if (rateSigninReturn) { rateSigninReturn = false; switchAppMode('audit'); }
    showBanner(canModerate()
      ? `Welcome back, ${currentUserDisplayName()}. ${isAdminUser() ? 'Admin' : 'Moderator'} tools are switched on.`
      : `Welcome back, ${currentUserDisplayName()}. Your audits will count toward your dashboard.`, 'success', 4500);
    return true;
  } catch (_) {
    showBanner('Unable to sign in right now.', 'warn');
    return false;
  }
}

function requestUserConfirmation(title, message, opts = {}) {
  return new Promise(resolve => {
    const modal = byId('confirm-action-modal');
    const titleEl = byId('confirm-modal-title');
    const msgEl = byId('confirm-modal-message');
    const cancelBtn = byId('confirm-modal-cancel-btn');
    const confirmBtn = byId('confirm-modal-confirm-btn');

    if (!modal || !cancelBtn || !confirmBtn) {
      resolve(false);
      return;
    }

    confirmBtn.textContent = (opts && opts.confirmLabel) || 'Delete';
    // Red for destructive actions (default); yellow for ordinary "go ahead" choices
    confirmBtn.className = opts && opts.tone === 'neutral'
      ? 'px-4 py-2 rounded-xl text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition'
      : 'px-4 py-2 rounded-xl text-xs font-extrabold bg-rose-600 text-white hover:bg-rose-700 transition';
    cancelBtn.textContent = (opts && opts.cancelLabel) || 'Cancel';
    if (titleEl) titleEl.textContent = title || 'Confirm Deletion';
    if (msgEl) msgEl.textContent = message || 'Are you sure you want to delete this item?';

    const cleanup = result => {
      modal.classList.add('hidden');
      syncOverlayBackdropLock();
      cancelBtn.removeEventListener('click', onCancel);
      confirmBtn.removeEventListener('click', onConfirm);
      resolve(result);
    };

    const onCancel = () => cleanup(false);
    const onConfirm = () => cleanup(true);

    cancelBtn.addEventListener('click', onCancel);
    confirmBtn.addEventListener('click', onConfirm);
    modal.classList.remove('hidden');
    syncOverlayBackdropLock();
  });
}

// =======================================================================
// 3. FOOTPATH WIDTH × DENSITY LEVEL MATRIX
// =======================================================================

const ZONING_OPTIONS = [
  'Residential',
  'Mixed use',
  'Commercial',
  'Civic',
  'Industrial',
  'Transport Hub'
];

// What each zoning means, shown when hovering or focusing a zoning choice
const ZONING_HINTS = {
  'Residential': 'Mostly homes: housing societies, chawls, bungalows. Few shops apart from small daily-needs stores.',
  'Mixed use': 'A mix of homes, shops and other everyday places: residential, retail, schools, colleges, places of worship and parks.',
  'Commercial': 'Mostly shops, markets, offices, malls or hotels. Busy in the day, quieter at night.',
  'Civic': 'Government offices area: ministries, municipal and ward offices, courts, police stations and public hospitals.',
  'Industrial': 'Factories, warehouses, workshops, docks or godowns. Trucks and loading are common.',
  'Transport Hub': 'Around a railway or metro station, bus depot or terminus, where walking crowds and buses, autos and taxis meet.'
};

// SimCity-style zoning colours and icons
const ZONING_STYLE = {
  'Residential':   { ink: '#15803D', fill: '#4BAE76', soft: '#DCFCE7', icon: '<path d="M3 11l9-7 9 7"></path><path d="M5 10v10h14V10"></path><path d="M10 20v-5h4v5"></path>' },
  'Mixed use':     { ink: '#7E22CE', fill: '#A27BD8', soft: '#F3E8FF', icon: '<path d="M4 21V9l8-5 8 5v12"></path><path d="M9 21v-4h6v4"></path><path d="M8 11h2M14 11h2M8 14.5h2M14 14.5h2"></path>' },
  'Commercial':    { ink: '#1D4ED8', fill: '#5B8DEB', soft: '#DBEAFE', icon: '<path d="M4 9l1.5-5h13L20 9"></path><path d="M4 9h16v1.5a2.7 2.7 0 0 1-5.3 0 2.7 2.7 0 0 1-5.4 0A2.7 2.7 0 0 1 4 10.5z"></path><path d="M5 13v7h14v-7"></path><path d="M10 20v-4h4v4"></path>' },
  'Civic':         { ink: '#0E7490', fill: '#3AAFC2', soft: '#CFFAFE', icon: '<path d="M3 10l9-6 9 6z"></path><path d="M5 10v9M9.5 10v9M14.5 10v9M19 10v9"></path><path d="M3 21h18"></path>' },
  'Industrial':    { ink: '#A16207', fill: '#D6AA3A', soft: '#FEF9C3', icon: '<path d="M3 21V11l5 3v-3l5 3V8l4-1v14"></path><path d="M17 7V3h3v18"></path><path d="M3 21h18"></path>' },
  'Transport Hub': { ink: '#334155', fill: '#7B889C', soft: '#E2E8F0', icon: '<rect x="5" y="3" width="14" height="14" rx="2.5"></rect><path d="M5 10h14"></path><path d="M8.5 13.5h.01M15.5 13.5h.01"></path><path d="M8 21l2-4M16 21l-2-4"></path>' }
};

function zoningIcon(z, cls = 'w-3.5 h-3.5') {
  const st = ZONING_STYLE[z];
  if (!st) return '';
  return `<svg class="${cls} shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${st.icon}</svg>`;
}

function zoningBadgeHtml(z) {
  const st = ZONING_STYLE[z];
  if (!st) return `<span class="px-2 py-0.5 rounded-md bg-gray-100 text-audit-slate text-[11px] font-bold">${escapeHtml(z || 'Unknown zoning')}</span>`;
  return `<span class="inline-flex items-center gap-1 pl-1.5 pr-2 py-px rounded-full text-[10px] font-bold leading-4 whitespace-nowrap text-white" style="background:${st.fill}">${zoningIcon(z, 'w-3 h-3')}${escapeHtml(z)}</span>`;
}

// Zoning picker on the rating form (drives the hidden #select-zoning)
function renderZoningChips() {
  const wrap = byId('zoning-chips');
  const select = byId('select-zoning');
  if (!wrap || !select) return;
  const current = select.value;
  const locked = select.disabled;
  wrap.innerHTML = ZONING_OPTIONS.map(z => {
    const st = ZONING_STYLE[z] || { ink: '#14181F', fill: '#6B7280', soft: '#F3F4F6' };
    const on = current === z;
    const style = on
      ? `background:${st.fill};border-color:${st.fill};color:#FFFFFF`
      : `color:${locked ? '#9CA3AF' : '#14181F'}`;
    return `<button type="button" role="radio" aria-checked="${on}" ${locked ? 'disabled' : ''}
        onclick="pickZoning('${escapeAttr(z)}')" data-zhint="${escapeAttr(ZONING_HINTS[z] || '')}" aria-description="${escapeAttr(ZONING_HINTS[z] || '')}"
        onmouseenter="showZoningHint(this)" onmouseleave="hideZoningHint(this)" onfocus="showZoningHint(this)" onblur="hideZoningHint(this)"
        class="flex items-center gap-1.5 rounded-full border border-gray-300 bg-white pl-2 pr-3 py-1.5 text-xs font-bold text-left transition ${locked ? (on ? '' : 'opacity-50') + ' cursor-not-allowed' : 'hover:bg-gray-50'}"
        style="${style}">
        <span style="color:${on ? '#FFFFFF' : st.fill}">${zoningIcon(z, 'w-4 h-4')}</span>
        <span class="leading-tight truncate">${escapeHtml(z)}</span>
      </button>`;
  }).join('') + `<p id="zoning-picked-hint" class="col-span-2 sm:col-span-3 text-[11px] text-audit-muted ${ZONING_HINTS[current] ? '' : 'hidden'}">${escapeHtml(ZONING_HINTS[current] || '')}</p>`;
}

function showZoningHint(btn) {
  const pop = byId('ctx-hint-pop');
  const text = btn && btn.getAttribute('data-zhint');
  if (!pop || !text || (window.matchMedia && !window.matchMedia('(hover: hover)').matches && document.activeElement !== btn)) return;
  hideCtxHint();
  pop.textContent = text;
  pop.classList.remove('hidden');
  pop.dataset.zone = '1';
  const r = btn.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = Math.min(Math.max(8, r.left + r.width / 2 - pw / 2), window.innerWidth - pw - 8);
  let top = r.bottom + 8;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 8);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}
function hideZoningHint() {
  const pop = byId('ctx-hint-pop');
  if (pop && pop.dataset.zone) { pop.classList.add('hidden'); delete pop.dataset.zone; }
}

function pickZoning(z) {
  const select = byId('select-zoning');
  if (!select || select.disabled) return;
  select.value = z;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

// Road size: vehicle lanes in both directions, or a street with no vehicles at all
const ROAD_SIZE_OPTIONS = [
  { id: 'pedestrian', label: 'Pedestrian-only (no vehicles)', short: 'Pedestrian-only' },
  { id: 'lane', label: 'Lane or gali (1 lane)', short: '1 lane' },
  { id: '2', label: '2 lanes', short: '2 lanes' },
  { id: '4', label: '4 lanes', short: '4 lanes' },
  { id: '6plus', label: '6 or more lanes', short: '6+ lanes' }
];
const ROAD_SIZE_IDS = ROAD_SIZE_OPTIONS.map(o => o.id);
function roadSizeShort(id) { return (ROAD_SIZE_OPTIONS.find(o => o.id === id) || {}).short || ''; }

const DENSITY_OPTIONS = [
  'Low Density',
  'Medium Density',
  'High Density'
];

const WIDTH_DENSITY_MATRIX = [
  {
    code: 'none',
    label: 'No footpath, shared with traffic',
    fullLabel: 'No footpath, people walk among traffic',
    criteria: 'There is no footpath and vehicles use the street, so people have to walk on the road or its edge.',
    scores: {
      'Low Density': 0,
      'Medium Density': 0,
      'High Density': 0
    }
  },
  {
    code: 'lt_0_9',
    label: '< 0.9 m',
    fullLabel: '< 0.9 m (Too narrow for 1 person)',
    criteria: 'Very cramped; narrower than a single comfortable walker and forces squeezing or stepping off.',
    scores: {
      'Low Density': 0,
      'Medium Density': 0,
      'High Density': 0
    }
  },
  {
    code: '0_9_to_1_2',
    label: '0.9 – 1.2 m',
    fullLabel: '0.9 – 1.2 m (Tight for 1 person)',
    criteria: 'Cramped single-file passage; tight shoulder clearance and zero room to pass oncoming walkers.',
    scores: {
      'Low Density': 35,
      'Medium Density': 20,
      'High Density': 10
    }
  },
  {
    code: '1_2_to_2_0',
    label: '1.2 – 2.0 m',
    fullLabel: '1.2 – 2.0 m (Tight for 2 people)',
    criteria: 'Fits up to 2 people side by side in tight quarters, but feels cramped when passing or when bags/strollers meet.',
    scores: {
      'Low Density': 65,
      'Medium Density': 50,
      'High Density': 30
    }
  },
  {
    code: '2_0_to_3_0',
    label: '2.0 – 3.0 m',
    fullLabel: '2.0 – 3.0 m (2–3 people side by side)',
    criteria: 'Comfortable for 2 people walking side by side with room for a 3rd person to pass.',
    scores: {
      'Low Density': 80,
      'Medium Density': 70,
      'High Density': 50
    }
  },
  {
    code: '3_0_to_5_0',
    label: '3.0 – 5.0 m',
    fullLabel: '3.0 – 5.0 m (3–4 walkers abreast)',
    criteria: 'Spacious for 3 to 4 people walking side by side with easy passing.',
    scores: {
      'Low Density': 95,
      'Medium Density': 85,
      'High Density': 70
    }
  },
  {
    code: '5_0_to_7_0',
    label: '5.0 – 7.0 m',
    fullLabel: '5.0 – 7.0 m (Very wide)',
    criteria: 'Broad walkway handling steady multi-directional foot traffic.',
    scores: {
      'Low Density': 100,
      'Medium Density': 95,
      'High Density': 85
    }
  },
  {
    code: '7_0_to_10_0',
    label: '7.0 – 10.0 m',
    fullLabel: '7.0 – 10.0 m (Broad avenue walkway)',
    criteria: 'Wide corridor supporting heavy pedestrian volume and buffers.',
    scores: {
      'Low Density': 100,
      'Medium Density': 100,
      'High Density': 95
    }
  },
  {
    code: 'gt_10_0',
    label: '> 10.0 m',
    fullLabel: '> 10.0 m (Civic promenade)',
    criteria: 'Expansive open walkway with ample space even at peak density.',
    scores: {
      'Low Density': 100,
      'Medium Density': 100,
      'High Density': 100
    }
  },
  {
    code: 'pedestrian',
    label: 'Pedestrian-only street',
    fullLabel: 'Pedestrian-only street (set by Road size)',
    criteria: 'The whole street is for people on foot: vehicles are banned or physically kept out, so no separate footpath is needed.',
    scores: {
      'Low Density': 100,
      'Medium Density': 100,
      'High Density': 100
    }
  }
];

function normalizeZoningValue(rawZoning, legacyCombined = '') {
  const candidate = String(rawZoning || '').trim();
  if (ZONING_OPTIONS.includes(candidate)) return candidate;
  const lower = `${candidate} ${legacyCombined}`.toLowerCase().trim();
  if (!lower) return 'Residential';
  if (/transport|station|depot|terminal|bus|rail|metro|hub/.test(lower)) return 'Transport Hub';
  if (/industrial|factory|warehouse|manufacturing|freight|midc/.test(lower)) return 'Industrial';
  if (/mixed/.test(lower)) return 'Mixed use';
  if (/commercial|market|shop|retail|bazaar|office/.test(lower)) return 'Commercial';
  if (/civic|institutional|school|hospital|government|public/.test(lower)) return 'Civic';
  if (/residential|housing|apartment|colony/.test(lower)) return 'Residential';
  return 'Residential';
}

function normalizeDensityValue(rawDensity, legacyCombined = '') {
  const candidate = String(rawDensity || '').trim();
  if (DENSITY_OPTIONS.includes(candidate)) return candidate;
  const lower = `${candidate} ${legacyCombined}`.toLowerCase();
  if (/high|dense|crowded|busy/.test(lower)) return 'High Density';
  if (/low|quiet|sparse|light/.test(lower)) return 'Low Density';
  return 'Medium Density';
}

function getWidthBandByCode(bandCode) {
  return WIDTH_DENSITY_MATRIX.find(b => b.code === bandCode) || WIDTH_DENSITY_MATRIX[3];
}

function computeMatrixWidthScore(bandCode, density) {
  const d = normalizeDensityValue(density);
  const band = getWidthBandByCode(bandCode);
  const val = band?.scores?.[d];
  return Number.isFinite(Number(val)) ? Number(val) : 50;
}

function describeMatrixWidthScore(bandCode, density) {
  const d = normalizeDensityValue(density);
  const band = getWidthBandByCode(bandCode);
  const score = computeMatrixWidthScore(bandCode, d);
  return `${band.label} at ${d} = ${score} / 100 (${band.criteria})`;
}

function getWidthLevelsForDensity(density) {
  const d = normalizeDensityValue(density);
  return WIDTH_DENSITY_MATRIX.map(band => {
    const score = computeMatrixWidthScore(band.code, d);
    return {
      code: band.code,
      score,
      title: `${score} · ${band.fullLabel}`,
      criteria: `${band.criteria} (${d})`
    };
  });
}

function getParameterLevels(paramDef, density = 'Medium Density') {
  if (!paramDef) return [];
  if (paramDef.id === 'footpath') {
    return getWidthLevelsForDensity(density);
  }
  if (paramDef.id === 'intersection') return crossingAcrossLevels(currentSession?.roadSize);
  return Array.isArray(paramDef.levels) ? paramDef.levels : [];
}

function inferWidthBandCodeFromScore(scoreVal, density = 'Medium Density') {
  const d = normalizeDensityValue(density);
  const n = Number(scoreVal);
  if (!Number.isFinite(n)) return '2_0_to_3_0';
  const isSpecial = code => code === 'none' || code === 'pedestrian';
  let bestBand = WIDTH_DENSITY_MATRIX.find(b => !isSpecial(b.code));
  let bestDiff = Infinity;
  WIDTH_DENSITY_MATRIX.forEach(band => {
    if (isSpecial(band.code)) return;
    const s = computeMatrixWidthScore(band.code, d);
    const diff = Math.abs(s - n);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestBand = band;
    }
  });
  return bestBand.code;
}

// =======================================================================
// 4. MMR BOUNDARY & 8 WEIGHTED PARAMETERS (SUM = 100%)
// =======================================================================

const MAX_WAYPOINTS = 50;
const MAX_SEGMENT_M = 1000; // a rated stretch can be at most 1 km long

// Cut a route at MAX_SEGMENT_M, placing the last point exactly at the limit.
function capRouteLength(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return { pts, cut: false };
  const out = [pts[0]];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const d = computePathLengthMeters([a, b]) || 0;
    if (total + d > MAX_SEGMENT_M) {
      const f = d > 0 ? (MAX_SEGMENT_M - total) / d : 0;
      const end = { lat: +(a.lat + (b.lat - a.lat) * f).toFixed(6), lng: +(a.lng + (b.lng - a.lng) * f).toFixed(6) };
      if (computePathLengthMeters([a, end]) > 1) out.push(end);
      return { pts: out, cut: true };
    }
    total += d;
    out.push(b);
  }
  return { pts: out, cut: false };
}
const ONE_KM_MSG = 'A rated stretch can be at most 1 km long, so the line stops here. Longer roads change along the way, and one score would hide their bad parts. Rate the rest of the road as a new stretch.';
const ONE_KM_WHY = 'Why at most 1 km? One rating gives the whole stretch a single score. Over a longer distance a road usually changes (footpath width, shops, crossings, traffic), so one score would hide the bad parts and colour the map wrongly. Rate a long road in pieces; they join up on the map as the same road.';

const MMR_GEOJSON_LNG_LAT = [
  [72.706269, 19.682343],
  [72.6958449, 19.4752092],
  [72.7191908, 19.4033363],
  [72.7520669, 19.2408454],
  [72.7740395, 19.0631179],
  [72.7520669, 18.9748319],
  [72.790519, 18.8670076],
  [72.86605, 18.9007914],
  [72.8907693, 18.8358166],
  [72.8344643, 18.8059197],
  [72.8064649, 18.6860436],
  [72.8552168, 18.6144789],
  [72.9805296, 18.6515662],
  [73.1119556, 18.6850317],
  [73.1195087, 18.7403114],
  [73.1222553, 18.8085731],
  [73.1435413, 18.8313208],
  [73.1854266, 18.8677108],
  [73.2348651, 18.83587],
  [73.3495349, 18.7474639],
  [73.364858, 18.777172],
  [73.459055, 18.8972241],
  [73.462835, 18.967307],
  [73.4508152, 19.0037305],
  [73.3684178, 19.0167144],
  [73.3436985, 19.1023828],
  [73.4041233, 19.0997875],
  [73.4178562, 19.1620649],
  [73.3436985, 19.247658],
  [73.327219, 19.3591214],
  [73.2255955, 19.4964018],
  [73.2283421, 19.5559401],
  [73.2558079, 19.5844072],
  [73.3217259, 19.6439131],
  [73.3656712, 19.7137396],
  [73.3162327, 19.8300494],
  [73.1926365, 19.8042101],
  [73.0827732, 19.7085683],
  [72.964791, 19.73723],
  [72.9756565, 19.7861201],
  [72.9756565, 19.8765495],
  [72.8438206, 19.8791324],
  [72.6213475, 19.8662173],
  [72.706269, 19.682343]
];

const MMR_POLYGON = MMR_GEOJSON_LNG_LAT.map(([lng, lat]) => [lat, lng]);

const MMR_BOUNDS = MMR_POLYGON.reduce(
  (acc, [lat, lng]) => ({
    minLat: Math.min(acc.minLat, lat),
    maxLat: Math.max(acc.maxLat, lat),
    minLng: Math.min(acc.minLng, lng),
    maxLng: Math.max(acc.maxLng, lng)
  }),
  { minLat: Infinity, maxLat: -Infinity, minLng: Infinity, maxLng: -Infinity }
);

function sanitizeCoordPoint(rawPt) {
  if (!rawPt) return null;
  if (Array.isArray(rawPt) && rawPt.length >= 2) {
    const lat = Number(rawPt[0]);
    const lng = Number(rawPt[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat: Math.round(lat * 1000000) / 1000000, lng: Math.round(lng * 1000000) / 1000000 };
  }
  if (typeof rawPt === 'object') {
    const lat = Number(rawPt.lat ?? rawPt.latitude);
    const lng = Number(rawPt.lng ?? rawPt.lon ?? rawPt.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return {
      lat: Math.round(lat * 1000000) / 1000000,
      lng: Math.round(lng * 1000000) / 1000000
    };
  }
  return null;
}

function isPointWithinMMR(pt) {
  const clean = sanitizeCoordPoint(pt);
  if (!clean) return false;
  const { lat, lng } = clean;
  if (
    lat < MMR_BOUNDS.minLat ||
    lat > MMR_BOUNDS.maxLat ||
    lng < MMR_BOUNDS.minLng ||
    lng > MMR_BOUNDS.maxLng
  ) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = MMR_POLYGON.length - 1; i < MMR_POLYGON.length; j = i++) {
    const xi = MMR_POLYGON[i][1];
    const yi = MMR_POLYGON[i][0];
    const xj = MMR_POLYGON[j][1];
    const yj = MMR_POLYGON[j][0];

    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function validateRouteWithinMMR(pts) {
  if (!Array.isArray(pts) || pts.length === 0) return { ok: true };
  const outIdx = pts.findIndex(pt => !isPointWithinMMR(pt));
  if (outIdx !== -1) {
    return {
      ok: false,
      index: outIdx,
      point: pts[outIdx],
      message: `Waypoint #${outIdx + 1} is outside the Mumbai Metropolitan Region (MMR). All route points must stay inside MMR.`
    };
  }
  return { ok: true };
}

const TIMING_SLOTS = [
  { id: 'morning', label: 'Morning' },
  { id: 'afternoon', label: 'Afternoon' },
  { id: 'evening', label: 'Evening' },
  { id: 'night', label: 'Night' }
];

const PARAMETERS = [
  {
    id: 'footpath',
    name: 'Footpath width',
    weight: 17,
    hint: 'No footpath and vehicles use the street? Choose "No footpath, people walk among traffic". For a street with no vehicles, set Road size to pedestrian-only instead.',
    textFieldLabel: 'Footpath width Notes',
    textFieldPlaceholder: 'Describe total footpath width or any obstacles on the edge...',
    levels: getWidthLevelsForDensity('Medium Density')
  },
  {
    id: 'continuity',
    name: 'Clear Path',
    weight: 10,
    hint: 'Can you keep walking without stopping or stepping off? Common obstacles: vendors, parking, bus stops, poles. Count them only if they get in the way. Where the footpath is missing for part of the stretch, treat each gap as a place you must step off. Kerb ramps are rated under Level & Step-free.',
    textFieldLabel: 'Clear Path Notes',
    textFieldPlaceholder: 'Note gaps in the footpath or what is in the way...',
    levels: [
      { score: 100, title: '100 · Clear all the way', criteria: 'Unbroken footpath with nothing in the way.' },
      { score: 75, title: '75 · One or two easy obstacles', criteria: 'One or two easy-to-pass obstacles, such as a vendor, parked vehicle or pole.' },
      { score: 50, title: '50 · Frequent obstacles', criteria: 'Vendors, parked vehicles or poles appear often but can be stepped around.' },
      { score: 25, title: '25 · Must step off often', criteria: 'Obstacles or gaps in the footpath regularly force walkers onto the road.' },
      { score: 0, title: '0 · Footpath unusably blocked', criteria: 'The footpath is blocked and cannot be used.' }
    ]
  },
  {
    id: 'level',
    name: 'Level & Step-free',
    weight: 8,
    hint: 'Can you walk the whole way without stepping up or down? This helps everyone: older people, prams, suitcases, trolleys, and anyone who might trip.',
    textFieldLabel: 'Level & Step-free Notes',
    textFieldPlaceholder: 'e.g. no ramp at the side lane, steep dips or property ramp obstructions at property entrances, two steps near the temple...',
    levels: [
      { score: 100, title: '100 · Level and ramped all the way', criteria: 'Usable kerb ramps wherever you cross, and the footpath stays level.' },
      { score: 75, title: '75 · Mostly level', criteria: 'Ramps at most crossings and only a few gentle dips or property ramp obstructions.' },
      { score: 50, title: '50 · Some steps or missing ramps', criteria: 'Ramps in some places only, or frequent dips or property ramp obstructions and a few steps.' },
      { score: 25, title: '25 · Many steps, few ramps', criteria: 'High kerbs and steps at most crossings and property entrances.' },
      { score: 0, title: '0 · Up and down all the way', criteria: 'No ramps and constant steps; many people walk on the road instead.' }
    ]
  },
  {
    id: 'surface',
    name: 'Surface Quality',
    weight: 8,
    textFieldLabel: 'Surface Quality Notes',
    textFieldPlaceholder: 'Describe paving condition, cracks, potholes, uneven tiles or puddles...',
    levels: [
      { score: 100, title: '100 · Smooth and level', criteria: 'Even paving with no cracks, potholes or puddles.' },
      { score: 75, title: '75 · Minor wear', criteria: 'Mostly smooth, with a few small cracks or worn patches.' },
      { score: 50, title: '50 · Some uneven spots', criteria: 'Noticeable uneven tiles, small dips or puddles.' },
      { score: 25, title: '25 · Many cracks or potholes', criteria: 'Broken paving in many places; hard to walk without watching your step.' },
      { score: 0, title: '0 · Broken paving', criteria: 'Widespread broken, missing or unsafe surface.' }
    ]
  },
  {
    id: 'intersection',
    name: 'Crossing Safety',
    weight: 13,
    hint: 'Two parts: crossing this road, and crossing the side streets and entrances you meet while walking along it.',
    textFieldLabel: 'Crossing Safety Notes',
    textFieldPlaceholder: 'Describe zebra or mid-block crossings, signals, refuge islands, divider gaps, sightlines, and driver yielding...',
    levels: [
      { score: 100, title: '100 · Signalled, refuge island, drivers stop', criteria: 'Clear crossings with signals or traffic calming, a refuge island on wide roads, and drivers who stop for walkers.' },
      { score: 75, title: '75 · Marked crossing, refuge, traffic slows', criteria: 'Visible crossings, with a refuge island where needed; vehicles generally slow down for walkers.' },
      { score: 50, title: '50 · Marked but un-enforced', criteria: 'Crossings or markings exist, but drivers rarely stop for walkers; markings may be faded, there is no refuge island, or the only place to wait in the middle is a divider gap that vehicles use for U-turns.' },
      { score: 25, title: '25 · No refuge, poor markings, fast traffic', criteria: 'Faded or missing crossings, no refuge island, fast or turning traffic, or tight sightlines.' },
      { score: 0, title: '0 · Unsafe crossings', criteria: 'No safe way to cross, at a junction or mid-block: no crossing, no refuge, and heavy conflict with traffic.' }
    ]
  },
  {
    id: 'shade',
    name: 'Shade & Seating',
    weight: 10,
    hint: 'Two parts: shade along the walk, and places to sit or rest.',
    textFieldLabel: 'Shade & Seating Notes',
    textFieldPlaceholder: 'Describe tree canopy, building/awning shade, benches, or resting spots along the street...',
    levels: [
      { score: 100, title: '100 · Abundant Shade & Convenient Seating', criteria: 'Strong tree canopy or overhang shade plus welcoming benches/resting spots.' },
      { score: 80, title: '80 · Mostly Shaded with Good Relief', criteria: 'Substantial shade across most of the walk and helpful resting options.' },
      { score: 60, title: '60 · Moderate Shade / Some Seating', criteria: 'Partial shade or occasional benches/ledges for brief rest.' },
      { score: 40, title: '40 · Limited Shade or Seating', criteria: 'Mostly exposed sun/rain with minimal resting places.' },
      { score: 20, title: '20 · Minimal Shade & No Seating', criteria: 'Very little shade and no places to rest along the stretch.' },
      { score: 0, title: '0 · Fully Exposed & No Seating', criteria: 'Completely unshaded and exposed with zero seating or shelter.' }
    ]
  },
  {
    id: 'cleanliness',
    name: 'Cleanliness',
    weight: 12,
    textFieldLabel: 'Cleanliness Notes',
    textFieldPlaceholder: 'Note litter, bins, debris, stagnant water, or sanitation along the footpath & edge...',
    levels: [
      { score: 100, title: '100 · Spotless', criteria: 'Clean walkway and street edge with no litter, dumping or stagnant water.' },
      { score: 75, title: '75 · Mostly clean, minor litter', criteria: 'Generally tidy, with only isolated wrappers or leaves.' },
      { score: 50, title: '50 · Some litter or debris', criteria: 'Noticeable litter, dust piles, or overflowing bins in spots.' },
      { score: 25, title: '25 · Frequent trash or stagnant water', criteria: 'Piles of garbage, food waste, or damp patches along the walk.' },
      { score: 0, title: '0 · Heavy dumping, unsanitary', criteria: 'Significant waste dumping or unsanitary conditions that make walking unpleasant.' }
    ]
  },
  {
    id: 'noise',
    name: 'Noise Levels',
    weight: 5,
    textFieldLabel: 'Noise Levels Notes',
    textFieldPlaceholder: 'Describe traffic honking, engine roar, construction, or street acoustic comfort...',
    levels: [
      { score: 100, title: '100 · Calm & conversational', criteria: 'Quiet or gentle street sound where normal conversation is effortless.' },
      { score: 75, title: '75 · Mild street sound', criteria: 'Low-to-moderate traffic or neighbourhood sounds without harsh honking.' },
      { score: 50, title: '50 · Moderate traffic noise', criteria: 'Steady road noise or occasional horns; conversation takes slight effort.' },
      { score: 25, title: '25 · Loud / frequent honking', criteria: 'Heavy traffic noise, frequent horns, or nearby work that makes conversation difficult.' },
      { score: 0, title: '0 · Deafening', criteria: 'Overwhelming continuous noise that causes immediate discomfort.' }
    ]
  },
  {
    id: 'personal_safety',
    name: 'Personal Safety, Eyes on Street & Lighting',
    weight: 12,
    hint: 'During daylight, check if lights are present and intact, or pick "Can\'t tell".',
    textFieldLabel: 'Personal Safety & Lighting Notes',
    textFieldPlaceholder: 'Note quiet stretches, active shops/windows (eyes on street), and lighting (dark patches, broken or missing lights)...',
    levels: [
      { score: 100, title: '100 · Shops, windows & people all along', criteria: 'Open shops, vendors, people at windows and balconies; someone is always in view.' },
      { score: 75, title: '75 · Many windows, steady passers-by', criteria: 'Windows or shops face most of the street; people walk past regularly.' },
      { score: 50, title: '50 · Some blank walls, quiet patches', criteria: 'A mix: shopfronts and windows in places, then blank walls or a quiet stretch.' },
      { score: 25, title: '25 · Mostly blank walls or shutters', criteria: 'Mainly compound walls or shuttered shops; few people about.' },
      { score: 0, title: '0 · Almost no one, walled-off', criteria: 'Hardly anyone around and no windows or doors facing the street; an empty, cut-off corridor.' }
    ]
  },
  {
    id: 'accessibility',
    name: 'Accessibility',
    weight: 5,
    hint: 'Does it work for people who need more? Two parts: room for a wheelchair or walking aid, and help for blind and low-vision walkers.',
    textFieldLabel: 'Accessibility Notes',
    textFieldPlaceholder: 'e.g. bollards too close for a wheelchair, open drain cover near the bus stop, tactile paving runs into a pole...',
    levels: [
      { score: 100, title: '100 · Works for everyone', criteria: 'No steps, ramps, wide path; tactile paving and beeping signals for the visually impaired.' },
      { score: 80, title: '80 · Wheelchair & pram friendly', criteria: 'Step-free and wide, but no tactile paving or signals for the visually impaired.' },
      { score: 60, title: '60 · Doable with effort', criteria: 'A few steps, steep ramps or narrow spots; little help for the visually impaired.' },
      { score: 40, title: '40 · Hard for wheelchairs & prams', criteria: 'Repeated steps or high kerbs push wheelchairs and prams onto the road; no help for the visually impaired.' },
      { score: 20, title: '20 · Only able walkers', criteria: 'Cannot be used with a wheelchair, pram or walking aid; unsafe for the visually impaired.' },
      { score: 0, title: '0 · Not usable', criteria: 'No usable step-free path; blocked or unsafe for all users, including the visually impaired.' }
    ]
  }
];

// Display order of the parameters on the form, report and breakdowns.
const PARAMETER_DISPLAY_ORDER = ['footpath', 'continuity', 'level', 'surface', 'intersection', 'accessibility', 'shade', 'personal_safety', 'cleanliness', 'noise'];
PARAMETERS.sort((a, b) => PARAMETER_DISPLAY_ORDER.indexOf(a.id) - PARAMETER_DISPLAY_ORDER.indexOf(b.id));

const TOTAL_WEIGHT = PARAMETERS.reduce((sum, p) => sum + p.weight, 0);

// Colour cue for dropdown options (native <option> can't be styled, so use coloured squares).
function scoreEmoji(score) {
  const n = Number(score);
  if (!Number.isFinite(n)) return '';
  if (n >= 80) return '\u{1F7E9} ';
  if (n >= 60) return '\u{1F7E8} ';
  if (n >= 40) return '\u{1F7E7} ';
  return '\u{1F7E5} ';
}

// Personal Safety = average of "eyes on street" (dropdown) and "lighting" (options above it).
const SAFETY_LIGHTING_HINTS = {
  well: 'Bright, even street lights along the whole stretch at night.',
  mostly: 'Lit for most of the stretch, with a darker patch or two.',
  patchy: 'Lights in some places only; several dark stretches.',
  unlit: 'No working street lights, or only a few broken ones.',
  na: "You visited in daylight and couldn't judge the lighting."
};
const SAFETY_LIGHTING_OPTIONS = [
  { id: 'well', label: 'Well lit', score: 100 },
  { id: 'mostly', label: 'Mostly lit', score: 75 },
  { id: 'patchy', label: 'Patchy', score: 50 },
  { id: 'unlit', label: 'Unlit/broken', score: 0 },
  { id: 'na', label: "Can't tell", score: null }
];

function normalizeSafetyDetail(raw, legacyScore) {
  const d = { eyes: null, lighting: null };
  if (raw && typeof raw === 'object') {
    const e = raw.eyes;
    const eyesLevels = (PARAMETERS.find(p => p.id === 'personal_safety')?.levels || []).map(l => l.score);
    if (e !== null && e !== undefined && e !== '' && eyesLevels.includes(Number(e))) d.eyes = Number(e);
    if (SAFETY_LIGHTING_OPTIONS.some(o => o.id === raw.lighting)) d.lighting = raw.lighting;
  } else if (legacyScore !== null && legacyScore !== undefined && legacyScore !== '' && Number.isFinite(Number(legacyScore))) {
    // Audits saved before lighting was added: the single score was eyes-on-street only.
    d.eyes = Number(legacyScore);
    d.lighting = 'na';
  }
  return d;
}

// Crossing a road of two lanes or fewer: no refuge island is needed, and on a quiet street speed
// breakers and light traffic can make crossing easy without any markings. Same scores as the wide-road
// levels in PARAMETERS, so only the wording changes with the road size.
const CROSSING_NARROW_LEVELS = [
  { score: 100, title: '100 · Easy: traffic slow, drivers stop', criteria: 'A short crossing where vehicles are slow (signal, raised crossing or speed breakers) and drivers stop for walkers.' },
  { score: 75, title: '75 · Marked crossing, or calm without one', criteria: 'A marked crossing where traffic slows, or a quiet street where speed breakers and light, slow traffic make crossing easy without markings.' },
  { score: 50, title: '50 · Traffic rarely slows', criteria: 'Markings or not, drivers rarely slow down; you wait for a gap.' },
  { score: 25, title: '25 · Fast traffic or poor sightlines', criteria: 'Vehicles move fast, or parked cars and bends hide oncoming traffic.' },
  { score: 0, title: '0 · Unsafe to cross', criteria: 'Heavy, fast traffic and nowhere safe to cross.' }
];
const NARROW_ROAD_SIZES = ['lane', '2', 'pedestrian'];
function crossingAcrossLevels(roadSize) {
  return NARROW_ROAD_SIZES.includes(roadSize) ? CROSSING_NARROW_LEVELS : (PARAMETERS.find(p => p.id === 'intersection')?.levels || []);
}

// Crossing Safety has two halves, like Personal Safety: crossing the road (across) and crossing the
// side streets, lanes and entrances met while walking along it (along). The score is their average.
const CROSSING_ALONG_OPTIONS = [
  { id: 'continuous', score: 100, label: 'Footpath carries on across, drivers give way',
    criteria: 'Side streets and entrances are crossed at footpath level (raised or continuous footpath), with tight corners so turning drivers slow down and give way.' },
  { id: 'ramped', score: 75, label: 'Short crossings, turning traffic slows',
    criteria: 'You step down to cross side streets, but the crossings are short and turning drivers generally slow down.' },
  { id: 'kerbs', score: 50, label: 'Wide openings, drivers rarely give way',
    criteria: 'Some side streets or entrances are wide open, and drivers rarely give way to walkers.' },
  { id: 'fast', score: 25, label: 'Wide corners, fast turning traffic',
    criteria: 'Wide, sweeping corners let vehicles turn fast, and you have to watch for cars at most side streets.' },
  { id: 'unsafe', score: 0, label: 'Dangerous at every side street',
    criteria: 'Fast turning traffic and long, open crossings at side streets and entrances; you have to dash across.' },
  { id: 'none', score: null, label: 'No side streets or entrances on this stretch',
    criteria: 'Nothing to cross while walking along this stretch, so only crossing the road counts.' }
];
// Shade & Seating has two halves: shade along the walk, and places to sit or rest. Score = average.
const SHADE_PART_OPTIONS = [
  { id: 's100', score: 100, label: 'Shaded almost all the way', criteria: 'Trees, buildings or awnings shade nearly the whole walk.' },
  { id: 's75', score: 75, label: 'Mostly shaded', criteria: 'Shade over most of the walk, with a few sunny gaps.' },
  { id: 's50', score: 50, label: 'Patchy shade', criteria: 'Shade comes and goes; about half the walk is in the sun.' },
  { id: 's25', score: 25, label: 'Little shade', criteria: 'Only a few shady spots; most of the walk is exposed.' },
  { id: 's0', score: 0, label: 'No shade', criteria: 'Fully exposed to sun and rain the whole way.' }
];
const REST_PART_OPTIONS = [
  { id: 'r100', score: 100, label: 'Seating every few minutes', criteria: 'Benches or proper seats at regular intervals along the walk.' },
  { id: 'r75', score: 75, label: 'Seating now and then', criteria: 'A few benches or seats, but long gaps between them.' },
  { id: 'r50', score: 50, label: 'Only informal spots', criteria: 'No proper seats, but ledges, steps or low walls where you can sit.' },
  { id: 'r25', score: 25, label: 'Hardly anywhere to rest', criteria: 'One or two places at most, and not comfortable.' },
  { id: 'r0', score: 0, label: 'Nowhere to rest', criteria: 'Nowhere at all to sit or rest along the stretch.' }
];
function normalizeShadeDetail(raw, legacyScore) {
  const d = { shade: null, rest: null };
  if (raw && typeof raw === 'object') {
    if (SHADE_PART_OPTIONS.some(o => o.id === raw.shade)) d.shade = raw.shade;
    if (raw.rest === 'na' || REST_PART_OPTIONS.some(o => o.id === raw.rest)) d.rest = raw.rest;
    if (raw.legacy !== undefined && Number.isFinite(Number(raw.legacy))) d.legacy = Number(raw.legacy);
  } else if (legacyScore !== null && legacyScore !== undefined && legacyScore !== '' && Number.isFinite(Number(legacyScore))) {
    // Rated before the two halves: keep the single combined score
    d.legacy = Number(legacyScore);
  }
  return d;
}
function computeShadeScore(d) {
  if (!d) return null;
  const sh = SHADE_PART_OPTIONS.find(o => o.id === d.shade), re = REST_PART_OPTIONS.find(o => o.id === d.rest);
  if (sh && re) return Math.round((sh.score + re.score) / 2);
  if (!d.shade && !d.rest && d.legacy !== undefined) return d.legacy;
  return null;
}

// Level & Step-free has two halves: kerb ramps where you cross, and how level the footpath stays. Score = average.
const LEVEL_RAMP_OPTIONS = [
  { id: 'k100', score: 100, label: 'Usable ramp at every crossing', criteria: 'Gentle kerb ramps with no lip at the bottom wherever you cross a road or side street, and nothing parked on them.' },
  { id: 'k75', score: 75, label: 'Ramps at most crossings', criteria: 'Ramps at most crossings and side streets; one or two are steep or have a small lip.' },
  { id: 'k50', score: 50, label: 'Some ramps, some steep or blocked', criteria: 'Ramps in some places only, or often steep, broken, or blocked by parked bikes and vendors.' },
  { id: 'k25', score: 25, label: 'Few ramps', criteria: 'Ramps are rare; you step down and up a high kerb at most crossings.' },
  { id: 'k0', score: 0, label: 'No ramps', criteria: 'No kerb ramps anywhere on this stretch.' },
  { id: 'none', score: null, label: 'Nothing to cross on this stretch', criteria: 'No crossings or side streets, so only how level the footpath is counts.' }
];
const LEVEL_PATH_OPTIONS = [
  { id: 'l100', score: 100, label: 'Level all the way', criteria: 'The footpath stays at one level: no steps, and property entrances cross at footpath height.' },
  { id: 'l75', score: 75, label: 'A few gentle dips or property ramp obstructions', criteria: 'A few gentle dips or property ramp obstructions at property entrances, easy to walk.' },
  { id: 'l50', score: 50, label: 'Frequent dips or property ramp obstructions, or a few steps', criteria: 'The footpath has dips or property ramp obstructions at many property entrances, or a few steps up or down.' },
  { id: 'l25', score: 25, label: 'Steps and high edges', criteria: 'Repeated steps, high footpath edges, or steep dips or property ramp obstructions; awkward even for able walkers.' },
  { id: 'l0', score: 0, label: 'Up and down all the way', criteria: 'Constant steps and drops; many people walk on the road instead.' }
];
function normalizeLevelDetail(raw) {
  const d = { ramps: null, path: null };
  if (raw && typeof raw === 'object') {
    if (LEVEL_RAMP_OPTIONS.some(o => o.id === raw.ramps)) d.ramps = raw.ramps;
    if (LEVEL_PATH_OPTIONS.some(o => o.id === raw.path)) d.path = raw.path;
  }
  return d;
}
function computeLevelScore(d) {
  if (!d) return null;
  const r = LEVEL_RAMP_OPTIONS.find(o => o.id === d.ramps), pth = LEVEL_PATH_OPTIONS.find(o => o.id === d.path);
  if (!r || !pth) return null;
  return r.score === null ? pth.score : Math.round((r.score + pth.score) / 2);
}

// Accessibility has two halves: on wheels or with a walking aid, and with little or no sight.
const ACCESS_MOVE_OPTIONS = [
  { id: 'm100', score: 100, label: 'Plenty of room all the way', criteria: 'Wide enough for a wheelchair everywhere, wide gaps between bollards, and no steep sideways tilt.' },
  { id: 'm75', score: 75, label: 'Mostly roomy', criteria: 'One or two tight spots, such as a narrow gap between bollards, but passable.' },
  { id: 'm50', score: 50, label: 'Doable with help', criteria: 'Several narrow spots or steep slopes; a wheelchair user would need help.' },
  { id: 'm25', score: 25, label: 'Pushed onto the road', criteria: 'Narrow stretches, bollards or slopes push wheelchairs and prams onto the road.' },
  { id: 'm0', score: 0, label: 'Not usable on wheels', criteria: 'Nowhere wide or flat enough for a wheelchair.' }
];
const ACCESS_SIGHT_OPTIONS = [
  { id: 'v100', score: 100, label: 'Tactile paving and audio signals', criteria: 'Continuous, correctly laid tactile paving, audio signals at crossings, and a clear edge to follow.' },
  { id: 'v75', score: 75, label: 'Clear edges, some tactile paving', criteria: 'An unbroken edge to follow by touch or cane and nothing at head height; tactile paving in places.' },
  { id: 'v50', score: 50, label: 'Some hazards', criteria: 'The edge comes and goes, with a few hazards such as poles, low signboards or uneven covers.' },
  { id: 'v25', score: 25, label: 'Many hazards', criteria: 'Tactile paving missing or leading into poles or walls, and frequent hazards along the way.' },
  { id: 'v0', score: 0, label: 'Unsafe without sight', criteria: 'Open drains, broken covers and obstacles everywhere; unsafe for blind and low-vision walkers.' }
];
const ACCESS_WATCH = [
  'Bollards set too close together for a wheelchair or pram',
  'Open, broken or rocking drain covers',
  'Tactile paving that leads into a pole, a wall or a parked vehicle',
  'A footpath that tilts sideways towards the road',
  'Signboards, branches or awnings at head height'
];
const ACCESS_CHECKED = [
  { id: 'wheelchair', label: 'Wheelchair' },
  { id: 'pram', label: 'Pram' },
  { id: 'stick', label: 'Walking stick' },
  { id: 'sight', label: 'Visually impaired' }
];
function normalizeAccessDetail(raw, legacyScore) {
  const d = { move: null, sight: null };
  if (raw && typeof raw === 'object') {
    if (ACCESS_MOVE_OPTIONS.some(o => o.id === raw.move)) d.move = raw.move;
    if (ACCESS_SIGHT_OPTIONS.some(o => o.id === raw.sight)) d.sight = raw.sight;
    if (raw.legacy !== undefined && Number.isFinite(Number(raw.legacy))) d.legacy = Number(raw.legacy);
  } else if (legacyScore !== null && legacyScore !== undefined && legacyScore !== '' && Number.isFinite(Number(legacyScore))) {
    d.legacy = Number(legacyScore);  // rated before the two halves
  }
  return d;
}
function computeAccessScore(d) {
  if (!d) return null;
  const a = ACCESS_MOVE_OPTIONS.find(o => o.id === d.move), b = ACCESS_SIGHT_OPTIONS.find(o => o.id === d.sight);
  if (a && b) return Math.round((a.score + b.score) / 2);
  if (!d.move && !d.sight && d.legacy !== undefined) return d.legacy;
  return null;
}
function normalizeAccessChecked(v) { return Array.isArray(v) ? ACCESS_CHECKED.map(o => o.id).filter(id => v.includes(id)) : []; }

function normalizeCrossingDetail(raw, legacyScore) {
  const d = { across: null, along: null };
  const acrossLevels = (PARAMETERS.find(p => p.id === 'intersection')?.levels || []).map(l => l.score);
  if (raw && typeof raw === 'object') {
    const a = raw.across;
    if (a !== null && a !== undefined && a !== '' && acrossLevels.includes(Number(a))) d.across = Number(a);
    if (raw.along === 'na' || CROSSING_ALONG_OPTIONS.some(o => o.id === raw.along)) d.along = raw.along;
  } else if (legacyScore !== null && legacyScore !== undefined && legacyScore !== '' && Number.isFinite(Number(legacyScore))) {
    // Rated before the two halves: the single score was about crossing the road
    d.across = Number(legacyScore);
    d.along = 'na';
  }
  return d;
}
function computeCrossingScore(d) {
  if (!d || d.across === null || d.across === undefined) return null;
  if (d.along === 'na' || d.along === 'none') return Number(d.across);
  const opt = CROSSING_ALONG_OPTIONS.find(o => o.id === d.along);
  if (!opt || opt.score === null) return null;
  return Math.round((Number(d.across) + opt.score) / 2);
}

// Every parameter score and every part score as its own number, for the database columns and for
// audit_json.subScores. A part marked "none" or "can't tell" is null.
const SCORE_COLUMNS = ['score_footpath', 'score_clear_path', 'score_level', 'score_surface', 'score_crossing', 'score_shade',
  'score_cleanliness', 'score_noise', 'safety_lighting_score', 'crossing_across', 'crossing_along', 'shade_cover', 'shade_rest',
  'level_ramps', 'level_path', 'access_wheels', 'access_sight', 'crossing_where', 'access_checked', 'surface_unpaved'];
function subScoresOf(sub) {
  const num = v => (hasRecordedScore(v) ? Number(v) : null);
  const optScore = (list, id) => { const o = list.find(x => x.id === id); return o && o.score !== null && o.score !== undefined ? o.score : null; };
  const sc = sub.scores || {};
  const cd = sub.crossingDetail || {}, sd = sub.shadeDetail || {}, ld = sub.levelDetail || {}, ad = sub.accessDetail || {}, sf = sub.safetyDetail || {};
  return {
    score_footpath: num(sc.footpath),
    score_clear_path: num(sc.continuity),
    score_level: num(sc.level),
    score_surface: num(sc.surface),
    score_crossing: num(sc.intersection),
    score_shade: num(sc.shade),
    score_cleanliness: num(sc.cleanliness),
    score_noise: num(sc.noise),
    safety_lighting_score: optScore(SAFETY_LIGHTING_OPTIONS, sf.lighting),
    crossing_across: num(cd.across),  // older ratings: normalizeCrossingDetail already moved the single score here
    crossing_along: optScore(CROSSING_ALONG_OPTIONS, cd.along),
    shade_cover: optScore(SHADE_PART_OPTIONS, sd.shade),
    shade_rest: optScore(REST_PART_OPTIONS, sd.rest),
    level_ramps: sub.widthBandCode === 'none' ? null : optScore(LEVEL_RAMP_OPTIONS, ld.ramps),
    level_path: sub.widthBandCode === 'none' ? null : optScore(LEVEL_PATH_OPTIONS, ld.path),
    access_wheels: optScore(ACCESS_MOVE_OPTIONS, ad.move),
    access_sight: optScore(ACCESS_SIGHT_OPTIONS, ad.sight),
    crossing_where: sub.crossingWhere || null,
    access_checked: Array.isArray(sub.accessChecked) && sub.accessChecked.length ? sub.accessChecked.slice() : null,
    // No footpath and the road edge is bare soil or gravel (Surface Quality); false otherwise
    surface_unpaved: sub.widthBandCode === 'none' && sub.surfaceUnpaved === true
  };
}

function computeSafetyScore(d) {
  if (!d || d.eyes === null || d.eyes === undefined) return null;
  if (d.lighting === 'na') return Number(d.eyes);
  const opt = SAFETY_LIGHTING_OPTIONS.find(o => o.id === d.lighting);
  if (!opt || opt.score === null) return null;
  return Math.round((Number(d.eyes) + opt.score) / 2);
}

// Neighbourhood list lives in neighbourhoods.json next to this page (edit it on GitHub; no code change needed).
// The last good copy is kept in the browser so the list still works offline or if the file is missing.
const NEIGHBOURHOOD_FILE = 'neighbourhoods.json';
const NEIGHBOURHOOD_CACHE_KEY = 'mumbai_neighbourhoods_v1';
let NEIGHBOURHOOD_GROUPS = [];
let NEIGHBOURHOOD_LOOKUP = new Map();
let NEIGHBOURHOOD_FLAT = [];

function neighbourhoodKey(raw) {
  return String(raw || '').toLowerCase().replace(/[(),]/g, ' ').replace(/\bmumbai\b/g, ' ').replace(/\s+/g, ' ').trim();
}
// Accepts { groups: [{ group, names: [], eastWest: [] }] }; returns false when the data is unusable.
function applyNeighbourhoodData(data) {
  const groups = Array.isArray(data?.groups) ? data.groups : null;
  if (!groups) return false;
  const clean = groups.map(g => {
    const names = [];
    (Array.isArray(g?.names) ? g.names : []).forEach(n => { if (typeof n === 'string' && n.trim()) names.push(n.trim()); });
    (Array.isArray(g?.eastWest) ? g.eastWest : []).forEach(n => {
      if (typeof n === 'string' && n.trim()) names.push(`${n.trim()} (East)`, `${n.trim()} (West)`);
    });
    return { group: String(g?.group || 'Other'), names };
  }).filter(g => g.names.length);
  if (!clean.length) return false;
  NEIGHBOURHOOD_GROUPS = clean;
  NEIGHBOURHOOD_LOOKUP = new Map();
  clean.forEach(g => g.names.forEach(n => { if (!NEIGHBOURHOOD_LOOKUP.has(neighbourhoodKey(n))) NEIGHBOURHOOD_LOOKUP.set(neighbourhoodKey(n), n); }));
  NEIGHBOURHOOD_FLAT = clean.flatMap(g => g.names.map(n => ({ name: n, group: g.group, key: neighbourhoodKey(n) })));
  applyNeighbourhoodExtras();
  return true;
}
// Returns the official spelling when the typed name is on the list, the typed text otherwise, '' when blank or just "Mumbai".
function canonicalNeighbourhood(raw) {
  const t = String(raw || '').trim();
  const k = neighbourhoodKey(t);
  if (!k) return '';
  return NEIGHBOURHOOD_LOOKUP.get(k) || t.replace(/\s+/g, ' ');
}
async function loadNeighbourhoodList() {
  try {
    const cached = localStorage.getItem(NEIGHBOURHOOD_CACHE_KEY);
    if (cached) applyNeighbourhoodData(JSON.parse(cached));
  } catch (_) { /* no saved copy */ }
  try {
    const res = await fetch(NEIGHBOURHOOD_FILE, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (applyNeighbourhoodData(data)) {
      try { localStorage.setItem(NEIGHBOURHOOD_CACHE_KEY, JSON.stringify(data)); } catch (_) { /* storage blocked */ }
      try { if (typeof renderAnalyticsView === 'function' && byId('analytics-container')) renderAnalyticsView(); } catch (_) { /* re-render is best effort */ }
    }
  } catch (err) {
    console.warn('Neighbourhood list could not be loaded; typed names still work.', err);
  }
}

// Neighbourhood suggestions: shows at most 5 relevant matches (names starting with what you typed first).
const SUGGEST_MAX = 5;
function findNeighbourhoodMatches(query) {
  const q = neighbourhoodKey(query);
  if (!q) return [];
  const scored = [];
  NEIGHBOURHOOD_FLAT.forEach(item => {
    let rank = -1;
    if (item.key.startsWith(q)) rank = 0;
    else if (item.key.split(' ').some(w => w.startsWith(q))) rank = 1;
    else if (item.key.includes(q)) rank = 2;
    if (rank >= 0) scored.push({ item, rank });
  });
  scored.sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, SUGGEST_MAX).map(x => x.item);
}
function initLocalitySuggest(inputId = 'input-locality', listId = 'locality-suggest') {
  const input = document.getElementById(inputId);
  const list = document.getElementById(listId);
  if (!input || !list) return;
  let matches = [], active = -1;
  const close = () => { list.classList.add('hidden'); input.setAttribute('aria-expanded', 'false'); active = -1; };
  const paint = () => {
    list.innerHTML = matches.map((m, i) => `
      <li role="option" id="${listId}-opt-${i}" data-i="${i}" aria-selected="${i === active}"
          class="px-3.5 py-2 cursor-pointer ${i === active ? 'bg-audit-accentSoft' : 'hover:bg-gray-50'}">
        <div class="text-sm font-semibold text-audit-ink leading-tight">${escapeHtml(m.name)}</div>
        <div class="text-[11px] text-audit-muted leading-tight mt-0.5">${escapeHtml(m.group)}</div>
      </li>`).join('');
  };
  const open = () => {
    if (input.disabled) return close();
    matches = findNeighbourhoodMatches(input.value);
    if (!matches.length || (matches.length === 1 && matches[0].name === input.value.trim())) return close();
    active = -1; paint();
    list.classList.remove('hidden'); input.setAttribute('aria-expanded', 'true');
  };
  const choose = i => {
    const m = matches[i]; if (!m) return;
    input.value = m.name;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    close();
  };
  input.addEventListener('input', open);
  input.addEventListener('focus', open);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', e => {
    if (list.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      paint();
    } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') close();
  });
  list.addEventListener('mousedown', e => {
    e.preventDefault();
    const li = e.target.closest('li[data-i]');
    if (li) choose(Number(li.dataset.i));
  });
}
initLocalitySuggest();
initLocalitySuggest('jn-locality', 'jn-locality-suggest');
loadNeighbourhoodList();

// ---- Suggested neighbourhood names (Supabase table neighbourhood_suggestions, see supabase-neighbourhoods.sql) ----
// A name typed that isn't on the list is saved with the rating and sent to admins as a suggestion.
// Approved names join the list for everyone; merged names point to the name they were merged into.
const NB_EXTRAS_CACHE_KEY = 'sow_neighbourhood_extras_v1';
const NB_ADDED_GROUP = 'Added by admins';
let NEIGHBOURHOOD_EXTRAS = { approved: [], merged: [] };
try { const c = JSON.parse(localStorage.getItem(NB_EXTRAS_CACHE_KEY) || 'null'); if (c && Array.isArray(c.approved) && Array.isArray(c.merged)) NEIGHBOURHOOD_EXTRAS = c; } catch (_) { /* no saved copy */ }

function applyNeighbourhoodExtras() {
  (NEIGHBOURHOOD_EXTRAS.approved || []).forEach(x => {
    const name = String(x.name || '').trim(), key = neighbourhoodKey(name);
    if (!key || NEIGHBOURHOOD_LOOKUP.has(key)) return;
    const groupName = String(x.group || '').trim() || NB_ADDED_GROUP;
    let g = NEIGHBOURHOOD_GROUPS.find(gr => gr.group === groupName);
    if (!g) { g = { group: groupName, names: [] }; NEIGHBOURHOOD_GROUPS.push(g); }
    g.names.push(name);
    NEIGHBOURHOOD_LOOKUP.set(key, name);
    NEIGHBOURHOOD_FLAT.push({ name, group: groupName, key });
  });
  (NEIGHBOURHOOD_EXTRAS.merged || []).forEach(x => {
    const key = neighbourhoodKey(x.name), into = String(x.into || '').trim();
    if (!key || !into || NEIGHBOURHOOD_LOOKUP.has(key)) return;
    NEIGHBOURHOOD_LOOKUP.set(key, NEIGHBOURHOOD_LOOKUP.get(neighbourhoodKey(into)) || into);
  });
}
function isListedNeighbourhood(raw) {
  const k = neighbourhoodKey(raw);
  return !k || NEIGHBOURHOOD_LOOKUP.has(k);
}
async function loadNeighbourhoodExtras() {
  if (!isSupabaseReady()) return;
  try {
    const { data, error } = await supabaseClient.from('neighbourhood_suggestions').select('name, area_group, status, merged_into').in('status', ['approved', 'merged']);
    if (error || !Array.isArray(data)) return;   // table not set up yet: the list still works
    NEIGHBOURHOOD_EXTRAS = {
      approved: data.filter(r => r.status === 'approved').map(r => ({ name: r.name, group: r.area_group || '' })),
      merged: data.filter(r => r.status === 'merged' && r.merged_into).map(r => ({ name: r.name, into: r.merged_into }))
    };
    try { localStorage.setItem(NB_EXTRAS_CACHE_KEY, JSON.stringify(NEIGHBOURHOOD_EXTRAS)); } catch (_) { /* storage blocked */ }
    applyNeighbourhoodExtras();
    updateLocalityNewNote();
  } catch (_) { /* best effort */ }
}
// Under the Neighbourhood box: say a new name will go to admins
function updateLocalityNewNote(inputId = 'input-locality', noteId = 'locality-new-note') {
  if (inputId === 'input-locality') updateLocalityNewNote('jn-locality', 'jn-locality-new-note');
  const input = byId(inputId), note = byId(noteId);
  if (!input || !note) return;
  const v = input.value.trim();
  const show = !input.disabled && v.length >= 2 && !isListedNeighbourhood(v);
  note.classList.toggle('hidden', !show);
}
// Send a new name to admins (once per name; a repeat is ignored)
async function suggestNeighbourhood(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || isListedNeighbourhood(name) || !isSupabaseReady()) return;
  if (typeof findProfanity === 'function' && findProfanity(name)) return;
  const row = { name, name_key: neighbourhoodKey(name), suggested_by_name: isSignedIn() ? currentUserDisplayName() : null };
  if (isSignedIn()) row.suggested_by = currentUserId();
  try { await supabaseClient.from('neighbourhood_suggestions').insert(row); } catch (_) { /* duplicate or table missing: fine */ }
}

const STORAGE_SAVED_KEY = 'mumbai_road_audit_saved_v3';
const STORAGE_SEGMENTS_KEY = 'mumbai_road_audit_dashboard_segments_v2';

// ---- About page: worked example of the score formula (uses the live weights) ----
const SCORE_DEMO_SHORT = { personal_safety: 'Personal safety', continuity: 'Continuity & kerbs' };
const SCORE_DEMO_FIRST = { footpath: 75, continuity: 50, surface: 75, intersection: 25, shade: 50, cleanliness: 75, noise: 50, personal_safety: 63, accessibility: 50 };

function renderScoreDemo(randomise = false) {
  const box = byId('score-demo');
  if (!box) return;
  const steps = [0, 25, 50, 75, 100];
  const pick = () => steps[Math.floor(Math.random() * steps.length)];
  const ratings = {};
  PARAMETERS.forEach(p => {
    ratings[p.id] = randomise
      ? (p.id === 'personal_safety' ? Math.round((pick() + pick()) / 2) : pick())
      : (SCORE_DEMO_FIRST[p.id] ?? 50);
  });
  // Now and then leave one parameter unrated, to show how the others are scaled up
  if (randomise && Math.random() < 0.4) {
    const skip = PARAMETERS[Math.floor(Math.random() * PARAMETERS.length)];
    ratings[skip.id] = null;
  }
  let points = 0, ratedWeight = 0;
  const rows = PARAMETERS.map(p => {
    const r = ratings[p.id];
    const rated = r !== null && r !== undefined;
    const pts = rated ? (p.weight * r) / 100 : 0;
    if (rated) { points += pts; ratedWeight += p.weight; }
    const name = SCORE_DEMO_SHORT[p.id] || p.name;
    return `
      <div class="grid grid-cols-[minmax(0,1fr)_2.5rem_2.75rem_3.25rem] sm:grid-cols-[minmax(0,1fr)_3rem_3rem_7rem_3.5rem] items-center gap-2 px-3 py-1.5 ${rated ? '' : 'text-audit-muted'}">
        <span class="truncate font-semibold ${rated ? 'text-audit-ink' : ''}">${escapeHtml(name)}</span>
        <span class="text-right">${p.weight}%</span>
        <span class="text-right font-bold ${rated ? '' : 'italic font-semibold'}" style="${rated ? `color:${scoreToColorHex(r)}` : ''}">${rated ? r : 'skip'}</span>
        <span class="hidden sm:block h-1.5 rounded-full bg-gray-100 overflow-hidden"><span class="block h-full rounded-full bg-audit-ink" style="width:${rated ? r : 0}%"></span></span>
        <span class="text-right font-extrabold ${rated ? 'text-audit-ink' : ''}">${rated ? pts.toFixed(1) : '—'}</span>
      </div>`;
  }).join('');
  const score = ratedWeight ? Math.round(((points * TOTAL_WEIGHT) / ratedWeight) * 10) / 10 : null;
  const band = score === null ? '' : (score >= 70 ? 'Good' : (score >= 40 ? 'Moderate' : 'Poor'));
  const sumLine = score === null ? 'Nothing rated'
    : (ratedWeight === TOTAL_WEIGHT
      ? `Points add up to <strong class="text-white">${points.toFixed(1)}</strong> (all ${TOTAL_WEIGHT}% rated)`
      : `${points.toFixed(1)} points from ${ratedWeight}% rated → ${points.toFixed(1)} × ${TOTAL_WEIGHT} ÷ ${ratedWeight} = <strong class="text-white">${score.toFixed(1)}</strong>`);
  box.innerHTML = `
    <div class="grid grid-cols-[minmax(0,1fr)_2.5rem_2.75rem_3.25rem] sm:grid-cols-[minmax(0,1fr)_3rem_3rem_7rem_3.5rem] gap-2 px-3 py-2 bg-gray-50 border-b border-audit-line text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">
      <span>Parameter</span><span class="text-right">Weight</span><span class="text-right">Rating</span><span class="hidden sm:block"></span><span class="text-right">Points</span>
    </div>
    <div class="py-1">${rows}</div>
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5 bg-audit-ink text-white">
      <span class="text-[11px] text-gray-300">${sumLine}</span>
      <span class="flex items-center gap-2">
        <span class="text-[10px] font-extrabold uppercase tracking-wider text-audit-accent">Audit score</span>
        <span class="text-lg font-extrabold">${score === null ? '—' : score.toFixed(1)}</span>
        ${band ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-white/15">${band}</span>` : ''}
      </span>
    </div>`;

  // Median: this audit plus two others on the same road
  const med = byId('score-demo-median');
  if (med && score !== null) {
    const others = [Math.max(0, Math.min(100, Math.round(score - 9.5))), Math.max(0, Math.min(100, Math.round(score + 14)))];
    const all = [score, ...others].sort((a, b) => a - b);
    med.innerHTML = `If two more people audit the same road and score it ${others[0].toFixed(1)} and ${others[1].toFixed(1)},
      the map shows the middle value: <strong class="text-audit-ink">${all.map(v => v.toFixed(1)).join(', ')} → ${all[1].toFixed(1)}</strong>.
      The median keeps one unusually high or low audit from pulling the road's score.`;
  }
}

function populateWeightsModalBreakdown() {
  document.querySelectorAll('[data-weights-breakdown]').forEach(box => {
    box.innerHTML = PARAMETERS.map((p, i) => `
      <div class="flex items-center justify-between gap-4 pr-2 sm:pr-4">
        <span class="pr-2 text-audit-slate">${escapeHtml(p.name)}</span>
        <strong class="w-16 sm:w-20 text-right whitespace-nowrap pl-4 sm:pl-6 shrink-0">${p.weight}%</strong>
      </div>
    `).join('') + `
      <div class="col-span-full pt-1.5 mt-1 border-t border-audit-line flex items-center justify-between font-extrabold">
        <span>Total Weight</span>
        <span>${TOTAL_WEIGHT}%</span>
      </div>
    `;
  });

  document.querySelectorAll('[data-width-matrix]').forEach(matrixBody => {
    matrixBody.innerHTML = WIDTH_DENSITY_MATRIX.map(band => {
      const sLow = band.scores['Low Density'];
      const sMed = band.scores['Medium Density'];
      const sHigh = band.scores['High Density'];
      return `
        <tr class="hover:bg-gray-50/80">
          <td class="py-2 px-3 font-bold text-audit-ink">${escapeHtml(band.label)}</td>
          <td class="py-2 px-3 font-extrabold" style="color:${scoreToColorHex(sLow)}">${sLow}</td>
          <td class="py-2 px-3 font-extrabold" style="color:${scoreToColorHex(sMed)}">${sMed}</td>
          <td class="py-2 px-3 font-extrabold" style="color:${scoreToColorHex(sHigh)}">${sHigh}</td>
        </tr>
      `;
    }).join('');
  });
}

// =======================================================================
// 5. PRIMARY REVIEW ID (REV-...), NUMERIC ROAD_ID & GEOMETRY HELPERS
// =======================================================================

function generatePrimaryReviewId() {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `REV-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function hasRecordedScore(val) {
  return val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val));
}

function computeMedian(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const med = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(med * 10) / 10;
}

// Text colour for a score background: a light tint of the same colour on dark backgrounds,
// a deep shade of it on light ones, pushed further until it is clearly readable
function contrastTextFor(hex) {
  const m = String(hex || '').replace('#', '');
  if (m.length !== 6) return '#FFFFFF';
  const rgb = [0, 2, 4].map(i => parseInt(m.slice(i, i + 2), 16));
  const lum = c => {
    const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const mix = (target, t) => rgb.map((v, i) => Math.round(v + (target[i] - v) * t));
  const L = lum(rgb);
  const goLight = (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.05);   // which direction has more room
  const target = goLight ? [255, 255, 255] : [0, 0, 0];
  // bold text on a coloured bar: aim for 3.6:1, so mid colours keep a tint instead of going black or white
  let t = goLight ? 0.78 : 0.62, c = mix(target, t);
  while (ratio(c, rgb) < 3.6 && t < 1) { t = Math.min(1, t + 0.03); c = mix(target, t); }
  return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
}

// Score bars always use white text: if a score colour is too light for that (amber, bright green),
// the bar is darkened slightly until white reads clearly on it
function barColorForWhiteText(hex) {
  const m = String(hex || '').replace('#', '');
  if (m.length !== 6) return hex;
  let rgb = [0, 2, 4].map(i => parseInt(m.slice(i, i + 2), 16));
  const lum = c => {
    const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  };
  for (let i = 0; i < 20 && 1.05 / (lum(rgb) + 0.05) < 3.6; i++) rgb = rgb.map(v => Math.round(v * 0.94));
  return '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
}

// A full-width score row filled with the rating colour, with white text
function scoreRowHtml(label, score, size = 'md', hint = '') {
  const has = hasRecordedScore(score);
  const bg = has ? barColorForWhiteText(scoreToColorHex(score)) : '#E5E7EB';
  const fg = has ? '#FFFFFF' : '#475569';
  const big = size === 'lg';
  return `<div class="flex items-center justify-between gap-3 rounded-${big ? '2xl px-4 py-2.5' : 'xl px-3 py-1.5'}" style="background:${bg};color:${fg}">
      <span class="${big ? 'text-xs' : 'text-[11px]'} font-bold inline-flex items-center">${escapeHtml(label)}${hint}</span>
      <span class="${big ? 'text-2xl' : 'text-sm'} font-extrabold tabular-nums whitespace-nowrap">${has ? `${Number(score).toFixed(1)} <span class="${big ? 'text-xs' : 'text-[10px]'} font-bold opacity-80">/ 100</span>` : 'Unscored'}</span>
    </div>`;
}

// A score shown on a pill filled with its rating colour
function scorePillHtml(score, size = 'md') {
  const has = hasRecordedScore(score);
  const bg = has ? barColorForWhiteText(scoreToColorHex(score)) : '#E5E7EB';
  const fg = has ? '#FFFFFF' : '#64748B';
  const cls = size === 'lg' ? 'px-3 py-1 text-xl' : size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-0.5 text-sm';
  const unit = size === 'lg' ? 'text-xs' : 'text-[10px]';
  return `<span class="inline-flex items-baseline gap-1 rounded-full font-extrabold tabular-nums whitespace-nowrap ${cls}" style="background:${bg};color:${fg}">${has ? `${Number(score).toFixed(1)}<span class="${unit} font-bold opacity-80">/ 100</span>` : 'Unscored'}</span>`;
}

function scoreToColorHex(score) {
  if (!hasRecordedScore(score)) return '#64748B';
  const clamped = Math.max(0, Math.min(100, Number(score)));
  const stops = [
    { pos: 0, rgb: [74, 4, 4] },
    { pos: 30, rgb: [136, 19, 55] },
    { pos: 50, rgb: [217, 119, 6] },
    { pos: 75, rgb: [77, 124, 15] },
    { pos: 100, rgb: [22, 163, 74] }
  ];
  let left = stops[0];
  let right = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (clamped >= stops[i].pos && clamped <= stops[i + 1].pos) {
      left = stops[i];
      right = stops[i + 1];
      break;
    }
  }
  const span = Math.max(0.0001, right.pos - left.pos);
  const t = (clamped - left.pos) / span;
  const r = Math.round(left.rgb[0] + (right.rgb[0] - left.rgb[0]) * t);
  const g = Math.round(left.rgb[1] + (right.rgb[1] - left.rgb[1]) * t);
  const b = Math.round(left.rgb[2] + (right.rgb[2] - left.rgb[2]) * t);
  return `#${[r, g, b].map(n => n.toString(16).padStart(2, '0')).join('')}`;
}

function normalizePathCoords(rawPath, rawStart, rawStop) {
  const pts = [];
  if (Array.isArray(rawPath)) {
    rawPath.forEach(item => {
      if (pts.length >= MAX_WAYPOINTS) return;
      const clean = sanitizeCoordPoint(item);
      if (clean) pts.push(clean);
    });
  } else if (typeof rawPath === 'string' && rawPath.trim()) {
    rawPath.split('|').forEach(pair => {
      if (pts.length >= MAX_WAYPOINTS) return;
      const [a, b] = pair.split(',').map(Number);
      const clean = sanitizeCoordPoint({ lat: a, lng: b });
      if (clean) pts.push(clean);
    });
  }
  if (pts.length === 0) {
    const s = sanitizeCoordPoint(rawStart);
    const e = sanitizeCoordPoint(rawStop);
    if (s) pts.push(s);
    if (pts.length < MAX_WAYPOINTS && e && (!s || s.lat !== e.lat || s.lng !== e.lng)) {
      pts.push(e);
    }
  }
  return pts.slice(0, MAX_WAYPOINTS);
}

function computeDistanceMeters(startPt, stopPt) {
  const s = sanitizeCoordPoint(startPt);
  const e = sanitizeCoordPoint(stopPt);
  if (!s || !e) return null;
  const toRad = deg => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(e.lat - s.lat);
  const dLng = toRad(e.lng - s.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(s.lat)) * Math.cos(toRad(e.lat)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function computePathLengthMeters(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = computeDistanceMeters(pts[i - 1], pts[i]);
    if (seg !== null) total += seg;
  }
  return Math.round(total);
}

// =======================================================================
// ROUTE GEOMETRY: one clean line per road, and how much two routes overlap
// =======================================================================
const OVERLAP_NEAR_M = 25;        // points this close to another line count as "on" it
const OVERLAP_WARN_SHARE = 0.3;   // warn / list when at least this share of a route overlaps
const GEO_LAT0 = 19.07;           // reference latitude for local metres across the MMR
const GEO_MX = 111320 * Math.cos((GEO_LAT0 * Math.PI) / 180), GEO_MY = 110540;

function toXY(p) { return { x: p.lng * GEO_MX, y: p.lat * GEO_MY }; }
function fromXY(q) { return { lat: q.y / GEO_MY, lng: q.x / GEO_MX }; }

// Points every `step` metres along a route (taps can be far apart, so sample the straight parts too)
function densifyRoute(pts, step = 10) {
  const out = [];
  if (!Array.isArray(pts) || pts.length < 2) return out;
  for (let i = 1; i < pts.length; i++) {
    const a = toXY(pts[i - 1]), b = toXY(pts[i]);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
  }
  return out;
}

function distToLineXY(q, lineXY) {
  let best = Infinity;
  for (let i = 1; i < lineXY.length; i++) {
    const a = lineXY[i - 1], b = lineXY[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    let t = L2 ? ((q.x - a.x) * dx + (q.y - a.y) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(q.x - (a.x + t * dx), q.y - (a.y + t * dy));
    if (d < best) best = d;
  }
  return best;
}

// Does a route cover point q? Alongside the route it counts within OVERLAP_NEAR_M, but past the
// route's ends only within a few metres, so a rating doesn't spill onto road it never reached.
const ROUTE_END_SLACK_M = 8;
function routeCoversXY(q, lineXY) {
  for (let i = 1; i < lineXY.length; i++) {
    const a = lineXY[i - 1], b = lineXY[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    const t = L2 ? ((q.x - a.x) * dx + (q.y - a.y) * dy) / L2 : 0;
    const beyondStart = i === 1 && t < 0, beyondEnd = i === lineXY.length - 1 && t > 1;
    const tc = Math.max(0, Math.min(1, t));
    const d = Math.hypot(q.x - (a.x + tc * dx), q.y - (a.y + tc * dy));
    if (d <= (beyondStart || beyondEnd ? ROUTE_END_SLACK_M : OVERLAP_NEAR_M)) return true;
  }
  return false;
}

// Closest point on a line (local metres) to q
function projectToLineXY(q, lineXY) {
  let best = null, bestD = Infinity;
  for (let i = 1; i < lineXY.length; i++) {
    const a = lineXY[i - 1], b = lineXY[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    let t = L2 ? ((q.x - a.x) * dx + (q.y - a.y) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const p = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}
function snapToDrawn(q, drawnXY) {
  let best = q, bestD = Infinity;
  drawnXY.forEach(l => { const p = projectToLineXY(q, l); if (p) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bestD) { bestD = d; best = p; } } });
  return best;
}

function bboxXY(lines, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  lines.forEach(l => l.forEach(q => { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }));
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}
function bboxesTouch(a, b) { return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1; }

// Share (0–1) of route A (lat/lng points) that lies within OVERLAP_NEAR_M of any of the lines (lat/lng)
function overlapShare(routePts, lines) {
  const samples = densifyRoute(routePts, 10);
  const linesXY = (lines || []).filter(l => Array.isArray(l) && l.length >= 2).map(l => l.map(toXY));
  if (!samples.length || !linesXY.length) return 0;
  if (!bboxesTouch(bboxXY([samples]), bboxXY(linesXY, OVERLAP_NEAR_M))) return 0;
  const near = samples.filter(q => linesXY.some(l => distToLineXY(q, l) <= OVERLAP_NEAR_M)).length;
  return near / samples.length;
}

// All lines of a road: its main route plus any added parts
function segmentLines(seg) {
  const main = Array.isArray(seg?.pathCoords) && seg.pathCoords.length >= 2 ? [seg.pathCoords] : [];
  return main.concat(Array.isArray(seg?.extraPaths) ? seg.extraPaths.filter(p => p.length >= 2) : []);
}

// One road, many traced routes: the longest becomes the main line; from the others, only the
// parts more than OVERLAP_NEAR_M away from what is already drawn are added.
function buildRoadGeometry(routes) {
  const valid = (routes || []).filter(r => Array.isArray(r) && r.length >= 2);
  if (!valid.length) return { main: [], extras: [], lengthMeters: null };
  const sorted = valid.slice().sort((a, b) => (computePathLengthMeters(b) || 0) - (computePathLengthMeters(a) || 0));
  const main = sorted[0];
  const drawnXY = [main.map(toXY)];
  const extras = [];
  sorted.slice(1).forEach(route => {
    const samples = densifyRoute(route, 8);
    let run = [];
    let runStartsOnLine = false;
    const flush = (endsOnLine = false) => {
      // Join the added part onto the line that is already drawn, so there is no gap
      if (run.length && runStartsOnLine) run[0] = snapToDrawn(run[0], drawnXY);
      if (run.length && endsOnLine) run[run.length - 1] = snapToDrawn(run[run.length - 1], drawnXY);
      if (run.length >= 2) {
        const lenM = run.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - run[i].x, q.y - run[i].y), 0);
        if (lenM >= OVERLAP_NEAR_M) { extras.push(run.map(fromXY)); drawnXY.push(run.slice()); }
      }
      run = [];
      runStartsOnLine = false;
    };
    samples.forEach((q, i) => {
      const far = drawnXY.every(l => distToLineXY(q, l) > OVERLAP_NEAR_M);
      if (far) {
        // start the added part from the last point on the line, so it joins up
        if (!run.length && i > 0) { run.push(samples[i - 1]); runStartsOnLine = true; }
        run.push(q);
      } else if (run.length) {
        run.push(q);
        flush(true);
      }
    });
    flush(false);
  });
  const lengthMeters = Math.round((computePathLengthMeters(main) || 0)
    + extras.reduce((s, e) => s + (computePathLengthMeters(e) || 0), 0));
  return { main, extras, lengthMeters };
}

// Split a road's lines into parts wherever the set of ratings that cover them changes.
// A rating covers a point if its traced route passes within OVERLAP_NEAR_M of it.
// Parts shorter than ROAD_PART_MIN_M are folded into a neighbour. Each part keeps the
// indices of the ratings that cover it, so its colour is the median of just those.
const ROAD_PART_MIN_M = 30;
function computeRoadParts(lines, routes, currentFlags = null) {
  const routesXY = (routes || []).map(r => (Array.isArray(r) ? r : []).map(toXY));
  const routeBoxes = routesXY.map(r => (r.length >= 2 ? bboxXY([r], OVERLAP_NEAR_M) : null));
  const parts = [];
  (lines || []).forEach((line, lineIndex) => {
    const samples = densifyRoute(line, 10);
    if (samples.length < 2) return;
    const keys = samples.map(q => {
      const covers = [];
      routesXY.forEach((r, idx) => {
        const bx = routeBoxes[idx];
        if (!bx || q.x < bx.x0 || q.x > bx.x1 || q.y < bx.y0 || q.y > bx.y1) return;
        if (routeCoversXY(q, r)) covers.push(idx);
      });
      return covers;
    });
    // runs of the same covering set; only ratings that still count split the road,
    // and stretches covered only by old ratings form their own (grey) parts
    let runs = [];
    keys.forEach((covers, i) => {
      const live = currentFlags ? covers.filter(c => currentFlags[c]) : covers;
      const key = live.length ? live.join(',') : (covers.length ? 'old' : '');
      const last = runs[runs.length - 1];
      if (last && last.key === key) last.idx.push(i);
      else runs.push({ key, covers, idx: [i] });
    });
    const runLen = run => {
      const a = Math.max(0, run.idx[0] - 1), b = run.idx[run.idx.length - 1];
      let s = 0; for (let k = a + 1; k <= b; k++) s += Math.hypot(samples[k].x - samples[k - 1].x, samples[k].y - samples[k - 1].y);
      return s;
    };
    // fold short (or uncovered) runs into the longer neighbour, then join runs that now match
    let changed = true;
    while (changed && runs.length > 1) {
      changed = false;
      for (let r = 0; r < runs.length; r++) {
        const run = runs[r];
        if (runLen(run) >= ROAD_PART_MIN_M && run.covers.length) continue;
        const prev = runs[r - 1], next = runs[r + 1];
        const into = !prev ? next : (!next ? prev : (runLen(prev) >= runLen(next) ? prev : next));
        if (!into) continue;
        if (into === prev) prev.idx.push(...run.idx); else next.idx.unshift(...run.idx);
        runs.splice(r, 1);
        for (let k = runs.length - 1; k > 0; k--) {
          if (runs[k].key === runs[k - 1].key) { runs[k - 1].idx.push(...runs[k].idx); runs.splice(k, 1); }
        }
        changed = true;
        break;
      }
    }
    runs.forEach((run, r) => {
      // each part ends on the first point of the next part, so neighbouring colours meet with no gap
      const from = run.idx[0], to = r < runs.length - 1 ? runs[r + 1].idx[0] : run.idx[run.idx.length - 1];
      const ptsXY = samples.slice(from, to + 1);
      if (ptsXY.length < 2) return;
      const latlngs = ptsXY.map(fromXY);
      parts.push({ lineIndex, latlngs, covers: run.covers, lengthMeters: Math.round(computePathLengthMeters(latlngs) || 0) });
    });
  });
  // Number parts from one end of the road to the other, along the main line's direction
  const main = (lines || [])[0];
  if (Array.isArray(main) && main.length >= 2) {
    const s = toXY(main[0]), e = toXY(main[main.length - 1]);
    const ux = e.x - s.x, uy = e.y - s.y, len = Math.hypot(ux, uy) || 1;
    const along = part => {
      const m = toXY(part.latlngs[Math.floor(part.latlngs.length / 2)]);
      return ((m.x - s.x) * ux + (m.y - s.y) * uy) / len;
    };
    parts.sort((p, q) => along(p) - along(q));
  }
  return parts;
}

// Smooth a road line through its points. Centripetal Catmull-Rom: unlike the plain (uniform)
// form, it never overshoots into a loop or hook when the points are unevenly spaced, e.g. a
// 240 m gap followed by a 20 m one at the start of a bend.
function buildSmoothCurve(pts, segmentsPerSpan = 14) {
  if (!Array.isArray(pts) || pts.length < 3) return Array.isArray(pts) ? pts : [];
  const kx = Math.cos((pts[0].lat || 0) * Math.PI / 180);  // so distances are true on the ground
  const xy = pts.map(p => ({ x: p.lng * kx, y: p.lat }));
  const n = xy.length;
  // Extend past each end by mirroring, so the end spans curve the same way
  const ext = [{ x: 2 * xy[0].x - xy[1].x, y: 2 * xy[0].y - xy[1].y }, ...xy,
               { x: 2 * xy[n - 1].x - xy[n - 2].x, y: 2 * xy[n - 1].y - xy[n - 2].y }];
  const knot = (a, b) => Math.max(Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)), 1e-9);
  const lerp = (a, b, ta, tb, t) => {
    const w = tb - ta < 1e-12 ? 0 : (t - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w };
  };
  const curved = [];
  for (let i = 0; i < n - 1; i++) {
    const P0 = ext[i], P1 = ext[i + 1], P2 = ext[i + 2], P3 = ext[i + 3];
    const t0 = 0, t1 = t0 + knot(P0, P1), t2 = t1 + knot(P1, P2), t3 = t2 + knot(P2, P3);
    for (let step = 0; step < segmentsPerSpan; step++) {
      if (step === 0) { curved.push(pts[i]); continue; }
      const t = t1 + (t2 - t1) * step / segmentsPerSpan;
      const A1 = lerp(P0, P1, t0, t1, t), A2 = lerp(P1, P2, t1, t2, t), A3 = lerp(P2, P3, t2, t3, t);
      const B1 = lerp(A1, A2, t0, t2, t), B2 = lerp(A2, A3, t1, t3, t);
      const C = lerp(B1, B2, t1, t2, t);
      curved.push({ lat: Math.round(C.y * 1e6) / 1e6, lng: Math.round(C.x / kx * 1e6) / 1e6 });
    }
  }
  curved.push(pts[n - 1]);
  return curved;
}

function getTodayIsoDate() {
  try {
    const now = new Date();
    const offsetMs = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
  } catch (_) {
    return '2026-12-15';
  }
}

function normalizeRoadKey(name, locality) {
  return `${String(name || '').trim().toLowerCase().replace(/\s+/g, ' ')}|${String(locality || '').trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

function allocateNextNumericRoadId(roadName, locality, opts = {}) {
  const key = normalizeRoadKey(roadName, locality);
  if (opts.reuseByName !== false && key.replace('|', '').trim()) {
    const existingSeg = (allSegments || []).find(s => normalizeRoadKey(s.roadName, s.locality) === key && Number.isFinite(Number(s.roadId)) && Number(s.roadId) >= 1);
    if (existingSeg) return Math.round(Number(existingSeg.roadId));
  }
  let maxId = 0;
  (allSegments || []).forEach(s => {
    const n = Number(s.roadId);
    if (Number.isFinite(n) && n > maxId) maxId = n;
  });
  loadSavedSubmissions().forEach(item => {
    const n = Number(item.submission?.roadId);
    if (Number.isFinite(n) && n > maxId) maxId = n;
  });
  return Math.round(maxId) + 1;
}

async function resolveRoadIdForSubmission(trimmedName, locality) {
  if (currentSession?.isExistingRoad && Number.isFinite(Number(currentSession.roadId)) && Number(currentSession.roadId) >= 1) {
    return Math.round(Number(currentSession.roadId));
  }

  // Same name and neighbourhood only joins a road whose line this route actually touches;
  // a separate stretch with the same name becomes its own road.
  const key = normalizeRoadKey(trimmedName, locality);
  const routePts = getCurrentPathPoints();
  const existingMatch = (allSegments || []).find(s => normalizeRoadKey(s.roadName, s.locality) === key
    && Number.isFinite(Number(s.roadId)) && Number(s.roadId) >= 1
    && overlapShare(routePts, segmentLines(s)) > 0);
  if (existingMatch) {
    return Math.round(Number(existingMatch.roadId));
  }

  if (isSupabaseReady()) {
    try {
      const { data, error } = await supabaseClient.rpc('get_next_road_id');
      const rpcNum = Number(data);
      if (!error && Number.isFinite(rpcNum) && rpcNum >= 1) {
        const localNext = allocateNextNumericRoadId(trimmedName, locality, { reuseByName: false });
        return Math.max(Math.round(rpcNum), localNext);
      }
    } catch (_) {}
  }

  return allocateNextNumericRoadId(trimmedName, locality, { reuseByName: false });
}

let memoryStorageFallback = {};

function safeGetStorage(key) {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      return localStorage.getItem(key);
    }
  } catch (_) {}
  return Object.prototype.hasOwnProperty.call(memoryStorageFallback, key)
    ? memoryStorageFallback[key]
    : null;
}

function safeSetStorage(key, value) {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.setItem(key, value);
      return true;
    }
  } catch (_) {}
  memoryStorageFallback[key] = String(value);
  return true;
}

// =======================================================================
// 6. SUBMISSION MODEL (PRIMARY ID = REVIEW ID) & STRICTLY LIVE STORAGE
// =======================================================================

function createEmptyScoresAndNotes() {
  const scores = {};
  const notes = {};
  PARAMETERS.forEach(p => {
    scores[p.id] = null;
    notes[p.id] = '';
  });
  return { scores, notes };
}

function createBlankSession(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const { scores, notes } = createEmptyScoresAndNotes();
  const pathCoords = normalizePathCoords(opts.pathCoords, opts.startCoord, opts.stopCoord);
  const primaryId = typeof opts.submissionId === 'string' && opts.submissionId.trim()
    ? opts.submissionId.trim()
    : generatePrimaryReviewId();
  const legacyCombined = String(opts.densityZoning || opts.density_zoning || '');
  // New audits start with zoning/density unselected; only prefill when a value was supplied.
  const zoning = (String(opts.zoning || '').trim() || legacyCombined.trim())
    ? normalizeZoningValue(opts.zoning, legacyCombined) : '';
  const density = (String(opts.density || '').trim() || legacyCombined.trim())
    ? normalizeDensityValue(opts.density, legacyCombined) : '';

  const mergedScores = { ...scores };
  const mergedNotes = { ...notes };
  if (opts.scores && typeof opts.scores === 'object') {
    PARAMETERS.forEach(p => {
      if (hasRecordedScore(opts.scores[p.id])) mergedScores[p.id] = Number(opts.scores[p.id]);
    });
  }
  if (opts.notes && typeof opts.notes === 'object') {
    PARAMETERS.forEach(p => {
      if (typeof opts.notes[p.id] === 'string') mergedNotes[p.id] = opts.notes[p.id];
    });
  }

  const safetyDetail = opts.safetyDetail && typeof opts.safetyDetail === 'object'
    ? normalizeSafetyDetail(opts.safetyDetail)
    : normalizeSafetyDetail(null, hasRecordedScore(opts.scores?.personal_safety) ? opts.scores.personal_safety : null);
  if (safetyDetail.eyes !== null) mergedScores.personal_safety = computeSafetyScore(safetyDetail);
  const crossingDetail = opts.crossingDetail && typeof opts.crossingDetail === 'object'
    ? normalizeCrossingDetail(opts.crossingDetail)
    : normalizeCrossingDetail(null, hasRecordedScore(opts.scores?.intersection) ? opts.scores.intersection : null);
  if (crossingDetail.across !== null) mergedScores.intersection = computeCrossingScore(crossingDetail);
  const shadeDetail = opts.shadeDetail && typeof opts.shadeDetail === 'object'
    ? normalizeShadeDetail(opts.shadeDetail)
    : normalizeShadeDetail(null, hasRecordedScore(opts.scores?.shade) ? opts.scores.shade : null);
  if (hasRecordedScore(computeShadeScore(shadeDetail))) mergedScores.shade = computeShadeScore(shadeDetail);
  const accessDetail = opts.accessDetail && typeof opts.accessDetail === 'object'
    ? normalizeAccessDetail(opts.accessDetail)
    : normalizeAccessDetail(null, hasRecordedScore(opts.scores?.accessibility) ? opts.scores.accessibility : null);
  if (hasRecordedScore(computeAccessScore(accessDetail))) mergedScores.accessibility = computeAccessScore(accessDetail);
  const levelDetail = normalizeLevelDetail(opts.levelDetail);
  mergedScores.level = opts.widthBandCode === 'none' ? null : computeLevelScore(levelDetail);

  return {
    submissionId: primaryId,
    roadId: Number.isFinite(Number(opts.roadId)) ? Number(opts.roadId) : null,
    isExistingRoad: Boolean(opts.isExistingRoad),
    isRatingExistingRoad: Boolean(opts.isRatingExistingRoad),
    isEditingSavedEntry: Boolean(opts.isEditingSavedEntry),
    bypassExistingPicker: Boolean(opts.bypassExistingPicker),
    auditDate: typeof opts.auditDate === 'string' && opts.auditDate.trim() ? opts.auditDate.trim() : getTodayIsoDate(),
    roadName: typeof opts.roadName === 'string' ? opts.roadName : '',
    locality: typeof opts.locality === 'string' ? opts.locality : '',
    stretchNotes: typeof opts.stretchNotes === 'string' ? opts.stretchNotes : '',
    zoning,
    density,
    widthBandCode: typeof opts.widthBandCode === 'string' ? opts.widthBandCode : null,
    noFootpath: opts.widthBandCode === 'none',
    roadSize: ROAD_SIZE_IDS.includes(opts.roadSize) ? opts.roadSize : null,
    sideMode: opts.sideMode === 'one' ? 'one' : 'both',
    sidesAnswered: Boolean(opts.sidesAnswered) || opts.sideMode === 'one',  // asked with nothing pre-selected
    side: ['N', 'S', 'E', 'W'].includes(opts.side) ? opts.side : null,
    sideRole: ['worse', 'other'].includes(opts.sideRole) ? opts.sideRole : null,
    alsoRateOtherSide: false,
    // Names of the places the route starts and ends at (from search, or looked up for tapped pins)
    startName: typeof opts.startName === 'string' ? opts.startName : '',
    stopName: typeof opts.stopName === 'string' ? opts.stopName : '',
    monsoon: opts.monsoon && typeof opts.monsoon === 'object' ? { ...opts.monsoon } : {},
    // Rated roads this new route overlaps that the reviewer said are a different stretch
    overlapDismissed: Array.isArray(opts.overlapDismissed) ? opts.overlapDismissed.map(Number).filter(Number.isFinite) : [],
    // Existing roads keep their road size, unless they never had one
    roadSizeFromRoad: Boolean(opts.isExistingRoad && ROAD_SIZE_IDS.includes(opts.roadSize)),
    pedestrianStreet: opts.roadSize === 'pedestrian' || opts.widthBandCode === 'pedestrian',
    surfaceUnpaved: opts.widthBandCode === 'none' && opts.surfaceUnpaved === true,
    crossingWhere: ['junction', 'midblock', 'both', 'none'].includes(opts.crossingWhere) ? opts.crossingWhere : null,
    accessChecked: normalizeAccessChecked(opts.accessChecked),
    pathCoords,
    startCoord: pathCoords.length > 0 ? pathCoords[0] : null,
    stopCoord: pathCoords.length > 1 ? pathCoords[pathCoords.length - 1] : null,
    timingSlot: TIMING_SLOTS.some(s => s.id === opts.timingSlot) ? opts.timingSlot : null,  // asked, never guessed: people often rate after the walk
    reviewerName: typeof opts.reviewerName === 'string' ? opts.reviewerName : '',
    userId: typeof opts.userId === 'string' && opts.userId ? opts.userId : null,
    scores: mergedScores,
    safetyDetail,
    crossingDetail,
    shadeDetail,
    accessDetail,
    levelDetail,
    notes: mergedNotes,
    createdAt: new Date().toISOString()
  };
}

let currentSession = createBlankSession();
let roadSourceMode = 'new';
let showExistingPicker = false;
let isSubmittingAudit = false;
let waypointPlacementPaused = false;
let expandedSubmissionIds = new Set();
let exportPanelExpanded = false;

function toggleExportDataPanel() {
  exportPanelExpanded = !exportPanelExpanded;
  syncExportDataPanelState();
}

function syncExportDataPanelState() {
  const panelEl = byId('saved-export-bar');
  const btnEl = byId('toggle-export-panel-btn');
  const chevronEl = byId('export-panel-chevron');
  if (panelEl) {
    panelEl.classList.toggle('hidden', !exportPanelExpanded);
    panelEl.classList.toggle('flex', exportPanelExpanded);
  }
  if (btnEl) {
    btnEl.setAttribute('aria-expanded', exportPanelExpanded ? 'true' : 'false');
  }
  if (chevronEl) {
    chevronEl.textContent = exportPanelExpanded ? '▾' : '▸';
  }
}

function normalizeSubmission(raw) {
  const base = createBlankSession();
  if (!raw || typeof raw !== 'object') return base;

  const legacyCombined = String(raw.densityZoning || raw.density_zoning || '');
  const zoning = normalizeZoningValue(raw.zoning, legacyCombined);
  const density = normalizeDensityValue(raw.density, legacyCombined);

  const rawFootpathScore = raw.scores?.footpath ?? raw.params?.footpath?.score;
  const hasRawFootpath = rawFootpathScore !== null && rawFootpathScore !== undefined && rawFootpathScore !== '' && Number.isFinite(Number(rawFootpathScore));
  let inferredBand = typeof raw.widthBandCode === 'string' && WIDTH_DENSITY_MATRIX.some(b => b.code === raw.widthBandCode)
    ? raw.widthBandCode
    : (hasRawFootpath ? inferWidthBandCodeFromScore(Number(rawFootpathScore), density) : null);

  const normRoadSize = ROAD_SIZE_IDS.includes(raw.roadSize) ? raw.roadSize : (inferredBand === 'pedestrian' ? 'pedestrian' : null);
  if (normRoadSize === 'pedestrian') inferredBand = 'pedestrian';
  else if (inferredBand === 'pedestrian') inferredBand = null;

  const scores = {};
  const notes = {};
  let safetyDetail = { eyes: null, lighting: null };
  let crossingDetail = { across: null, along: null };
  let shadeDetail = { shade: null, rest: null };
  let accessDetail = { move: null, sight: null };
  let levelDetail = { ramps: null, path: null };
  PARAMETERS.forEach(p => {
    if (p.id === 'footpath') {
      scores.footpath = inferredBand ? computeMatrixWidthScore(inferredBand, density) : null;
    } else if (p.id === 'personal_safety') {
      const legacyRaw = raw.scores?.personal_safety ?? raw.params?.personal_safety?.score;
      safetyDetail = raw.safetyDetail && typeof raw.safetyDetail === 'object'
        ? normalizeSafetyDetail(raw.safetyDetail)
        : normalizeSafetyDetail(null, legacyRaw);
      scores.personal_safety = computeSafetyScore(safetyDetail);
    } else if (p.id === 'intersection') {
      const legacyRaw = raw.scores?.intersection ?? raw.params?.intersection?.score;
      crossingDetail = raw.crossingDetail && typeof raw.crossingDetail === 'object'
        ? normalizeCrossingDetail(raw.crossingDetail)
        : normalizeCrossingDetail(null, legacyRaw);
      scores.intersection = computeCrossingScore(crossingDetail);
    } else if (p.id === 'shade') {
      const legacyRaw = raw.scores?.shade ?? raw.params?.shade?.score;
      shadeDetail = raw.shadeDetail && typeof raw.shadeDetail === 'object'
        ? normalizeShadeDetail(raw.shadeDetail)
        : normalizeShadeDetail(null, legacyRaw);
      scores.shade = computeShadeScore(shadeDetail);
    } else if (p.id === 'accessibility') {
      const legacyRaw = raw.scores?.accessibility ?? raw.params?.accessibility?.score;
      accessDetail = raw.accessDetail && typeof raw.accessDetail === 'object'
        ? normalizeAccessDetail(raw.accessDetail)
        : normalizeAccessDetail(null, legacyRaw);
      scores.accessibility = computeAccessScore(accessDetail);
    } else if (p.id === 'level') {
      levelDetail = normalizeLevelDetail(raw.levelDetail);
      scores.level = (raw.widthBandCode === 'none' || raw.noFootpath) ? null : computeLevelScore(levelDetail);
    } else {
      const validScores = getParameterLevels(p, density).map(l => l.score);
      const rawScore = raw.scores?.[p.id] ?? raw.params?.[p.id]?.score;
      const hasSc = rawScore !== null && rawScore !== undefined && rawScore !== '';
      const parsed = hasSc ? Number(rawScore) : null;
      scores[p.id] = hasSc && validScores.includes(parsed) ? parsed : null;
      // No footpath means there is no path to be continuous
      if (p.id === 'continuity' && inferredBand === 'none') scores.continuity = 0;
    }
    notes[p.id] = typeof raw.notes?.[p.id] === 'string'
      ? raw.notes[p.id]
      : (typeof raw.params?.[p.id]?.note === 'string' ? raw.params[p.id].note : '');
  });

  const preservedId = typeof raw.submissionId === 'string' && raw.submissionId.trim()
    ? raw.submissionId.trim()
    : (typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : base.submissionId);

  const pathCoords = normalizePathCoords(raw.pathCoords, raw.startCoord, raw.stopCoord);
  const rawRev = typeof raw.reviewerName === 'string' ? raw.reviewerName.trim() : '';
  return {
    submissionId: preservedId,
    roadId: Number.isFinite(Number(raw.roadId)) ? Number(raw.roadId) : null,
    isExistingRoad: Boolean(raw.isExistingRoad),
    bypassExistingPicker: Boolean(raw.bypassExistingPicker),
    auditDate: typeof raw.auditDate === 'string' && raw.auditDate.trim() ? raw.auditDate.trim() : base.auditDate,
    roadName: typeof raw.roadName === 'string' ? raw.roadName : (typeof raw.road_name === 'string' ? raw.road_name : ''),
    locality: typeof raw.locality === 'string' ? raw.locality : '',
    stretchNotes: typeof raw.stretchNotes === 'string' ? raw.stretchNotes : '',
    zoning,
    density,
    widthBandCode: inferredBand,
    noFootpath: inferredBand === 'none',
    roadSize: normRoadSize,
    pedestrianStreet: normRoadSize === 'pedestrian',
    surfaceUnpaved: raw.widthBandCode === 'none' && raw.surfaceUnpaved === true && Number(raw.scores?.surface) === 25,
    crossingWhere: ['junction', 'midblock', 'both', 'none'].includes(raw.crossingWhere) ? raw.crossingWhere : null,
    accessChecked: normalizeAccessChecked(raw.accessChecked),
    sideMode: raw.sideMode === 'one' ? 'one' : 'both',
    side: raw.sideMode === 'one' && ['N', 'S', 'E', 'W'].includes(raw.side) ? raw.side : null,
    sideRole: raw.sideMode === 'one' ? (raw.sideRole === 'other' ? 'other' : 'worse') : null,
    startName: typeof raw.startName === 'string' ? raw.startName.slice(0, 120) : '',
    stopName: typeof raw.stopName === 'string' ? raw.stopName.slice(0, 120) : '',
    monsoon: raw.monsoon && typeof raw.monsoon === 'object' ? { ...raw.monsoon } : {},
    overlapDismissed: Array.isArray(raw.overlapDismissed) ? raw.overlapDismissed.map(Number).filter(Number.isFinite) : [],
    pathCoords,
    startCoord: pathCoords.length > 0 ? pathCoords[0] : null,
    stopCoord: pathCoords.length > 1 ? pathCoords[pathCoords.length - 1] : null,
    timingSlot: TIMING_SLOTS.some(s => s.id === raw.timingSlot)
      ? raw.timingSlot
      : (TIMING_SLOTS.some(s => s.id === raw.timing_slot) ? raw.timing_slot : 'evening'),
    reviewerName: rawRev || sessionAnonymousReviewerName,
    // Account that submitted this audit (null when submitted without an account)
    userId: typeof raw.userId === 'string' && raw.userId.trim() ? raw.userId.trim() : null,
    scores,
    safetyDetail,
    crossingDetail,
    shadeDetail,
    accessDetail,
    levelDetail,
    notes,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt
      ? raw.createdAt
      : (typeof raw.submittedAt === 'string' && raw.submittedAt ? raw.submittedAt : base.createdAt)
  };
}

function loadSavedSubmissions() {
  const raw = safeGetStorage(STORAGE_SAVED_KEY);
  if (raw !== null) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(item => {
          const record = item && typeof item === 'object' ? item : {};
          const sub = normalizeSubmission(record.submission || record);
          return {
            savedId: `saved-${sub.submissionId}`,
            savedAt: typeof record.savedAt === 'string' && record.savedAt ? record.savedAt : sub.createdAt,
            submission: sub
          };
        });
      }
    } catch (_) {}
  }
  return [];
}

function writeSavedSubmissions(list) {
  try {
    const dedupedMap = new Map();
    (Array.isArray(list) ? list : []).forEach(item => {
      const record = item && typeof item === 'object' ? item : {};
      const sub = normalizeSubmission(record.submission || record);
      dedupedMap.set(sub.submissionId, {
        savedId: `saved-${sub.submissionId}`,
        savedAt: record.savedAt || sub.createdAt,
        submission: sub
      });
    });
    safeSetStorage(STORAGE_SAVED_KEY, JSON.stringify(Array.from(dedupedMap.values())));
    updateSavedCountBadge();
  } catch (err) {
    surfaceRuntimeError('Save Submissions', err);
  }
}

function updateSavedCountBadge() {
  try {
    const count = String(loadSavedSubmissions().length);
    setElText('header-saved-badge', count);
  } catch (_) {}
}

// =======================================================================
// 7. SCORING & MEDIAN AGGREGATION BY NUMERIC ROAD_ID
// =======================================================================

function computeSubmissionWeightedScore(sub) {
  const s = normalizeSubmission(sub);
  let weightedSum = 0;
  let recordedWeight = 0;
  PARAMETERS.forEach(p => {
    const val = s.scores?.[p.id];
    if (hasRecordedScore(val)) {
      weightedSum += (Number(val) * p.weight) / 100;
      recordedWeight += p.weight;
    }
  });
  if (recordedWeight === 0) return null;
  const normalized = recordedWeight === TOTAL_WEIGHT ? weightedSum : (weightedSum * TOTAL_WEIGHT) / recordedWeight;
  return Math.round(normalized * 10) / 10;
}

function formatScoreDisplay(score) {
  return hasRecordedScore(score) ? `${Number(score).toFixed(1)}` : '—';
}

function rebuildSegmentsFromSubmissions(submissionsList) {
  const grouped = new Map();

  (Array.isArray(submissionsList) ? submissionsList : []).forEach(entry => {
    const recordObj = entry && typeof entry === 'object' ? entry : {};
    const sub = normalizeSubmission(recordObj.submission || recordObj);
    const pts = normalizePathCoords(sub.pathCoords, sub.startCoord, sub.stopCoord);
    if (!sub.roadName.trim() || pts.length < 2) return;

    const roadId = Number.isFinite(Number(sub.roadId)) && Number(sub.roadId) >= 1
      ? Math.round(Number(sub.roadId))
      : allocateNextNumericRoadId(sub.roadName, sub.locality);
    const normalizedSub = { ...sub, roadId };

    const score = computeSubmissionWeightedScore(normalizedSub);
    const record = {
      submissionId: normalizedSub.submissionId,
      auditDate: normalizedSub.auditDate,
      slotId: normalizedSub.timingSlot,
      zoning: normalizedSub.zoning,
      density: normalizedSub.density,
      widthBandCode: normalizedSub.widthBandCode,
      roadSize: normalizedSub.roadSize || null,
      side: normalizedSub.sideMode === 'one' ? normalizedSub.side : null,
      sideRole: normalizedSub.sideRole || null,
      monsoon: normalizedSub.monsoon && normalizedSub.monsoon.water ? normalizedSub.monsoon : null,
      reviewerName: getEffectiveReviewerName(normalizedSub.reviewerName),
      userId: normalizedSub.userId || null,
      score,
      paramScores: { ...normalizedSub.scores },
      paramNotes: { ...normalizedSub.notes }
    };

    if (!grouped.has(roadId)) {
      grouped.set(roadId, {
        id: `road-${roadId}`,
        roadId,
        roadName: normalizedSub.roadName.trim(),
        locality: (normalizedSub.locality || 'Mumbai').trim(),
        zoning: normalizedSub.zoning,
        density: normalizedSub.density,
        auditDate: normalizedSub.auditDate || '',
        stretchNotes: normalizedSub.stretchNotes || '',
        pathCoords: pts,
        lengthMeters: computePathLengthMeters(pts),
        routes: [],
        submissions: []
      });
    }
    grouped.get(roadId).routes.push(pts);
    grouped.get(roadId).submissions.push(record);
  });

  return Array.from(grouped.values())
    .sort((a, b) => Number(a.roadId) - Number(b.roadId))
    .map(group => {
      const geom = buildRoadGeometry(group.routes);
      const { routes, ...rest } = group;
      const mainDrawn = geom.main.length >= 3 ? buildSmoothCurve(geom.main, 14) : geom.main;
      const parts = computeRoadParts([mainDrawn, ...geom.extras], routes, group.submissions.map(isRatingCurrent)).map(part => {
        const allRecs = part.covers.map(i => group.submissions[i]).filter(Boolean);
        const recs = allRecs.filter(isRatingCurrent);
        const slotMedians = {};
        TIMING_SLOTS.forEach(slot => {
          slotMedians[slot.id] = computeMedian(recs.filter(r => r.slotId === slot.id).map(r => r.score).filter(v => hasRecordedScore(v)));
        });
        return {
          ...part,
          ...partSideMedians(part, recs),
          ratingCount: recs.length,
          median: computeMedian(recs.map(r => r.score).filter(v => hasRecordedScore(v))),
          slotMedians,
          lastRatedDate: newestDate(allRecs),
          stale: recs.length === 0,
          faded: recs.length > 0 && recs.every(r => ratingAgeDays(r) > RATING_FADE_DAYS)
        };
      });
      return finalizeSegmentMedians({ ...rest, pathCoords: geom.main, extraPaths: geom.extras, lengthMeters: geom.lengthMeters, parts });
    });
}

// Footpath quality by side for one part of a road. Sides are relative to the way the part's
// line runs: left and right. A rating of one footpath counts for its side; a rating of the
// whole road (both sides similar) counts for both.
function partSideMedians(part, recs) {
  const ll = Array.isArray(part?.latlngs) ? part.latlngs : [];
  if (ll.length < 2 || !recs.some(r => hasRecordedScore(r.score))) return { hasSides: false };
  const a = ll[0], b = ll[ll.length - 1];
  const dx = (b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180), dy = b.lat - a.lat;
  const L = Math.hypot(dx, dy) || 1;
  const leftVec = [-dy / L, dx / L];
  const isLeft = code => (SIDE_VEC[code][0] * leftVec[0] + SIDE_VEC[code][1] * leftVec[1]) > 0;
  // Every road shows both footpaths; until a side is rated on its own, both carry the same ratings
  const geoLeft = Object.keys(SIDE_VEC).reduce((best, c) => (SIDE_VEC[c][0] * leftVec[0] + SIDE_VEC[c][1] * leftVec[1]) > (SIDE_VEC[best][0] * leftVec[0] + SIDE_VEC[best][1] * leftVec[1]) ? c : best, 'N');
  const fromWhole = !recs.some(r => r.side && SIDE_VEC[r.side]);
  const left = [], right = [];
  let leftCode = null, rightCode = null;
  recs.forEach(r => {
    if (!hasRecordedScore(r.score)) return;
    if (!r.side || !SIDE_VEC[r.side]) { left.push(r.score); right.push(r.score); return; }
    if (isLeft(r.side)) { left.push(r.score); leftCode = leftCode || r.side; }
    else { right.push(r.score); rightCode = rightCode || r.side; }
  });
  leftCode = leftCode || SIDE_OPPOSITE[rightCode] || geoLeft;
  rightCode = rightCode || SIDE_OPPOSITE[leftCode] || SIDE_OPPOSITE[geoLeft];
  return { hasSides: true, sidesFromWhole: fromWhole, sideLeft: { code: leftCode, median: computeMedian(left), count: left.length },
           sideRight: { code: rightCode, median: computeMedian(right), count: right.length } };
}

// ---- Seasons in Mumbai, by the date the road was walked ----
// Monsoon 1 Jun – 15 Oct · Winter 16 Oct – 15 Mar · Summer 16 Mar – 31 May
const SEASONS = [
  { id: 'winter', label: 'Winter', range: '16 Oct – 15 Mar' },
  { id: 'summer', label: 'Summer', range: '16 Mar – 31 May' },
  { id: 'monsoon', label: 'Monsoon', range: '1 Jun – 15 Oct' }
];
function seasonOf(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
  if (!m) return null;
  const md = Number(m[2]) * 100 + Number(m[3]);
  if (md >= 601 && md <= 1015) return 'monsoon';
  if (md >= 316 && md <= 531) return 'summer';
  return 'winter';
}

// ---- How old a rating is ----
const RATING_MAX_AGE_DAYS = 730;   // older ratings stop counting towards the map
const RATING_FADE_DAYS = 365;      // roads and parts whose newest rating is older than this are faded
function ratingAgeDays(rec) {
  const d = String(rec?.auditDate || rec?.createdAt || '').slice(0, 10);
  const t = Date.parse(d);
  if (!Number.isFinite(t)) return 0;
  return Math.floor((Date.now() - t) / 86400000);
}
function isRatingCurrent(rec) { return ratingAgeDays(rec) <= RATING_MAX_AGE_DAYS; }
function newestDate(recs) {
  return (recs || []).map(r => String(r?.auditDate || '').slice(0, 10)).filter(Boolean).sort().pop() || '';
}

function finalizeSegmentMedians(seg) {
  const allSubs = Array.isArray(seg.submissions) ? seg.submissions : [];
  // Only ratings from the last two years count towards the scores shown
  const subs = allSubs.filter(isRatingCurrent);
  const lastRatedDate = newestDate(allSubs);
  const stale = subs.length === 0 && allSubs.length > 0;
  const faded = !stale && subs.every(r => ratingAgeDays(r) > RATING_FADE_DAYS);
  const slotMedians = {};
  TIMING_SLOTS.forEach(slot => {
    const vals = subs
      .filter(s => s.slotId === slot.id)
      .map(s => s.score)
      .filter(v => hasRecordedScore(v));
    slotMedians[slot.id] = computeMedian(vals);
  });

  const allScores = subs.map(s => s.score).filter(v => hasRecordedScore(v));
  const overallMedian = computeMedian(allScores);

  const paramMedians = {};
  PARAMETERS.forEach(p => {
    const vals = subs.map(s => s.paramScores?.[p.id]).filter(v => hasRecordedScore(v));
    paramMedians[p.id] = computeMedian(vals);
  });

  const latestSub = allSubs[0] || null;
  const zoning = normalizeZoningValue(latestSub?.zoning || seg.zoning);
  const density = normalizeDensityValue(latestSub?.density || seg.density);
  const roadSize = (allSubs.find(s => ROAD_SIZE_IDS.includes(s.roadSize)) || {}).roadSize || null;

  return {
    ...seg,
    zoning,
    density,
    roadSize,
    slotMedians,
    overallMedian,
    paramMedians,
    submissionCount: allSubs.length,
    currentCount: subs.length,
    reviewerCount: new Set(allSubs.map(s => s.reviewerName)).size,
    lastRatedDate,
    stale,
    faded
  };
}

function persistSegmentsToStorage(segments) {
  safeSetStorage(STORAGE_SEGMENTS_KEY, JSON.stringify(Array.isArray(segments) ? segments : []));
}

// =======================================================================
// 8. LIVE SUPABASE SYNC (STRICTLY EMPTY WHEN DISCONNECTED OR EMPTY)
// =======================================================================

function describeSupabaseError(err) {
  const msg = String(err?.message || err || 'Unknown error');
  if (/offensive language/i.test(msg)) return PROFANITY_MSG;
  if (/took too long/i.test(msg)) {
    return 'The database is taking too long to respond. Check your connection and try again.';
  }
  if (/invalid api key|jwt|apikey/i.test(msg)) {
    return 'Supabase key invalid; no entries loaded.';
  }
  if (/does not exist|relation .* road_audits|schema cache/i.test(msg)) {
    return 'Supabase table "road_audits" not found; no entries loaded.';
  }
  if (/permission denied|row-level security|rls/i.test(msg)) {
    return 'Supabase RLS restricted access; no entries loaded.';
  }
  return 'Supabase unreachable; no entries loaded.';
}

// New audits are inserted (allowed for everyone); edits of saved entries are upserts (admins only, enforced by RLS).
async function upsertSubmissionToSupabase(sub, medianRating, isEdit = false) {
  if (!isSupabaseReady()) {
    updateSupabaseStatusDisplay('error');
    return { ok: false, reason: 'not-configured', detail: 'Supabase disconnected.' };
  }
  const writeRow = async row => {
    if (!isEdit) return supabaseClient.from('road_audits').insert(row);
    const res = await supabaseClient.from('road_audits').update(row).eq('id', row.id).select('id');
    if (!res.error && Array.isArray(res.data) && res.data.length === 0) {
      if (isAdminUser()) return supabaseClient.from('road_audits').upsert(row, { onConflict: 'id' });
      return { error: { message: 'This rating is not in the database yet, so it could not be updated.' } };
    }
    return res;
  };
  try {
    const fullRow = {
      id: sub.submissionId,
      user_id: sub.userId || null,
      road_id: Number(sub.roadId),
      road_name: sub.roadName.trim(),
      locality: (sub.locality || 'Mumbai').trim(),
      zoning: sub.zoning,
      density: sub.density,
      width_band: sub.widthBandCode || null,
      road_size: sub.roadSize || null,
      road_side: sub.sideMode === 'one' && SIDE_LABELS[sub.side] ? sub.side : 'both',
      personal_safety: hasRecordedScore(sub.scores?.personal_safety) ? Number(sub.scores.personal_safety) : null,
      accessibility: hasRecordedScore(sub.scores?.accessibility) ? Number(sub.scores.accessibility) : null,
      safety_eyes: sub.safetyDetail && sub.safetyDetail.eyes !== null && sub.safetyDetail.eyes !== undefined ? Number(sub.safetyDetail.eyes) : null,
      safety_lighting: sub.safetyDetail && sub.safetyDetail.lighting ? String(sub.safetyDetail.lighting) : null,
      audit_date: sub.auditDate || null,
      timing_slot: sub.timingSlot,
      overall_median: medianRating,
      ...subScoresOf(sub),
      audit_json: { ...sub, subScores: subScoresOf(sub) },
      updated_at: new Date().toISOString()
    };
    if (!fullRow.user_id) delete fullRow.user_id;
    let { error } = await writeRow(fullRow);

    // Score columns not added to the database yet (supabase-scores.sql): save without them.
    // The same numbers are still kept in audit_json.subScores.
    if (error && /column|schema cache/i.test(String(error.message || '')) && SCORE_COLUMNS.some(c => String(error.message || '').includes(c))) {
      const withoutScores = { ...fullRow };
      SCORE_COLUMNS.forEach(c => delete withoutScores[c]);
      ({ error } = await writeRow(withoutScores));
      if (!error) console.info('[sow] Score columns are missing in Supabase; run supabase-scores.sql to add them.');
    }

    // Database not updated for width_band yet: retry without it before falling back further
    if (error && /width_band|road_size|road_side/i.test(String(error.message || ''))) {
      const { width_band, road_size, road_side, ...withoutNew } = fullRow;
      SCORE_COLUMNS.forEach(c => delete withoutNew[c]);
      ({ error } = await writeRow(withoutNew));
    }

    if (error && /column|schema cache/i.test(String(error.message || ''))) {
      const fallbackRow = {
        id: sub.submissionId,
        road_id: Number(sub.roadId),
        road_name: sub.roadName.trim(),
        audit_json: sub
      };
      const retry = await writeRow(fallbackRow);
      error = retry.error;
    }

    if (error) {
      const friendly = describeSupabaseError(error);
      updateSupabaseStatusDisplay('error');
      return { ok: false, error, detail: friendly };
    }
    updateSupabaseStatusDisplay('connected');
    return { ok: true };
  } catch (err) {
    const friendly = describeSupabaseError(err);
    updateSupabaseStatusDisplay('error');
    return { ok: false, error: err, detail: friendly };
  }
}

async function deleteSubmissionFromSupabase(submissionId) {
  if (!isSupabaseReady() || !submissionId) return { ok: false, reason: 'not-ready' };
  try {
    const { error } = await supabaseClient
      .from('road_audits')
      .delete()
      .eq('id', submissionId);
    if (error) {
      return { ok: false, error, detail: describeSupabaseError(error) };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err, detail: describeSupabaseError(err) };
  }
}

function applyEmptyLiveState() {
  writeSavedSubmissions([]);
  allSegments = [];
  filteredSegments = [];
  selectedSegmentId = null;
  persistSegmentsToStorage([]);
  applyFiltersAndRender();
  if (currentView === 'saved') renderSavedRoadsView();
  if (currentView === 'analytics') renderAnalyticsView(); else if (currentView === 'leaderboard') renderLeaderboardView();
  if (currentView === 'account') renderAccountView();
  if (roadSourceMode === 'existing' && showExistingPicker) {
    renderExistingRoadPickerList();
  }
}

// ---- First-load state: the map, sidebar, lists and analysis show spinners until data arrives ----
let isInitialDataLoading = true;

const DATA_LOAD_TIMEOUT_MS = 20000;

// Rejects if a request takes longer than `ms`, so a stalled network can't leave spinners running forever.
function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} took too long (over ${Math.round(ms / 1000)} s)`)), ms); })
  ]).finally(() => clearTimeout(timer));
}

function markDataLoaded(failed = false, reason = '') {
  isInitialDataLoading = false;
  setTimeout(refreshLocalNames, 300);
  const overlay = byId('map-loading-overlay');
  if (!overlay) return;
  if (failed) {
    overlay.classList.remove('is-done');
    byId('map-loading-spinner')?.classList.add('hidden');
    setElText('map-loading-label', 'Could not load audited roads');
    setElText('map-loading-sub', reason || 'Check your internet connection and try again.');
    byId('map-loading-actions')?.classList.remove('hidden');
  } else {
    overlay.classList.add('is-done');
  }
}

function dismissLoadingOverlay() {
  byId('map-loading-overlay')?.classList.add('is-done');
}

function showLoadingState() {
  isInitialDataLoading = true;
  const overlay = byId('map-loading-overlay');
  if (overlay) overlay.classList.remove('is-done');
  byId('map-loading-spinner')?.classList.remove('hidden');
  byId('map-loading-actions')?.classList.add('hidden');
  setElText('map-loading-label', 'Loading audited roads…');
  setElText('map-loading-sub', 'Fetching the latest walkability scores');
}

async function retryInitialLoad() {
  showLoadingState();
  if (!isSupabaseReady()) initSupabaseClient();
  applyFiltersAndRender();
  await refreshFromCloud(false);
}

function loadingBlockHtml(label) {
  return `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-8 flex flex-col items-center justify-center gap-3 text-center" role="status">
      <span class="sw-spinner sw-spinner-lg"></span>
      <div class="text-sm font-bold text-audit-ink">${escapeHtml(label)}</div>
      <div class="text-[11px] text-audit-muted">Fetching the latest submissions from the database</div>
    </div>`;
}

async function refreshFromCloud(showFeedback = false) {
  loadNeighbourhoodExtras();
  if (!isSupabaseReady()) {
    updateSupabaseStatusDisplay('error');
    markDataLoaded(true, window.supabase ? 'The database is not configured.' : 'The database library did not load. Check your connection or ad blocker, then try again.');
    applyEmptyLiveState();
    if (showFeedback) showToast('Supabase disconnected; map and submissions remain empty.', 'info');
    return false;
  }

  try {
    let { data, error } = await withTimeout(supabaseClient
      .from('road_audits')
      .select('id, road_id, road_name, locality, zoning, density, personal_safety, accessibility, safety_eyes, safety_lighting, audit_date, timing_slot, audit_json, updated_at, user_id')
      .order('updated_at', { ascending: false }), DATA_LOAD_TIMEOUT_MS, 'Loading audits');
    if (error && /column|schema cache|updated_at|zoning|density|personal_safety|accessibility|safety_eyes|safety_lighting|user_id/i.test(String(error.message || ''))) {
      const fallbackQuery = await withTimeout(supabaseClient
        .from('road_audits')
        .select('*'), DATA_LOAD_TIMEOUT_MS, 'Loading audits');
      data = fallbackQuery.data;
      error = fallbackQuery.error;
    }
    if (error) throw error;

    const cloudById = new Map();
    (data || []).forEach(row => {
      if (!row || typeof row !== 'object') return;
      const rawJson = row.audit_json && typeof row.audit_json === 'object' ? row.audit_json : {};
      const primaryId = String(rawJson.submissionId || row.id || '').trim();
      if (!primaryId) return;
      const mergedScores = { ...(rawJson.scores || {}) };
      if (hasRecordedScore(row.personal_safety) && !hasRecordedScore(mergedScores.personal_safety)) {
        mergedScores.personal_safety = Number(row.personal_safety);
      }
      if (hasRecordedScore(row.accessibility) && !hasRecordedScore(mergedScores.accessibility)) {
        mergedScores.accessibility = Number(row.accessibility);
      }
      const cloudSafetyDetail = rawJson.safetyDetail && typeof rawJson.safetyDetail === 'object'
        ? rawJson.safetyDetail
        : (hasRecordedScore(row.safety_eyes) || row.safety_lighting
          ? { eyes: hasRecordedScore(row.safety_eyes) ? Number(row.safety_eyes) : null, lighting: row.safety_lighting || null }
          : undefined);
      const sub = normalizeSubmission({
        ...rawJson,
        ...(cloudSafetyDetail ? { safetyDetail: cloudSafetyDetail } : {}),
        scores: mergedScores,
        id: primaryId,
        submissionId: primaryId,
        roadId: Number.isFinite(Number(row.road_id)) ? Number(row.road_id) : rawJson.roadId,
        roadName: rawJson.roadName || row.road_name || '',
        locality: rawJson.locality || row.locality || '',
        zoning: rawJson.zoning || row.zoning,
        density: rawJson.density || row.density,
        auditDate: rawJson.auditDate || row.audit_date || getTodayIsoDate(),
        timingSlot: rawJson.timingSlot || row.timing_slot || 'evening',
        userId: row.user_id ? String(row.user_id) : (rawJson.userId || null)
      });
      cloudById.set(primaryId, {
        savedId: `saved-${primaryId}`,
        savedAt: row.updated_at || sub.createdAt,
        submission: sub
      });
    });

    const cloudList = Array.from(cloudById.values());
    writeSavedSubmissions(cloudList);
    allSegments = rebuildSegmentsFromSubmissions(cloudList);
    persistSegmentsToStorage(allSegments);

    updateSupabaseStatusDisplay('connected');
    markDataLoaded(false);
    setTimeout(openSharedLinkIfReady, 400);

    if (allSegments.length > 0) {
      if (!selectedSegmentId || !allSegments.some(s => s.id === selectedSegmentId)) {
        selectedSegmentId = allSegments[0].id;
      }
      applyFiltersAndRender();
      fitMapToAllSegments();
      if (showFeedback) showToast('Connected', 'success');
    } else {
      selectedSegmentId = null;
      applyFiltersAndRender();
      if (showFeedback) showToast('Connected (0 rows)', 'info');
    }
    loadJunctionRatings();

    if (currentView === 'saved') renderSavedRoadsView();
    if (currentView === 'analytics') renderAnalyticsView(); else if (currentView === 'leaderboard') renderLeaderboardView();
    if (currentView === 'account') renderAccountView();
    if (roadSourceMode === 'existing' && showExistingPicker) {
      renderExistingRoadPickerList();
    }
    return true;
  } catch (err) {
    const friendly = describeSupabaseError(err);
    updateSupabaseStatusDisplay('error');
    markDataLoaded(true, friendly);
    applyEmptyLiveState();
    if (showFeedback) {
      showToast(friendly, 'info');
    }
    return false;
  }
}

// =======================================================================
// 9. MODE SWITCHING, SUBMISSIONS HIERARCHY & EXISTING/NEW ROAD FLOW
// =======================================================================

let appMode = 'dashboard';
let currentView = 'audit';

function syncBodyScrollMode() {
  try {
    if (!document.body) return;
    const isDashboard = appMode === 'dashboard';
    const isMobile = (typeof window.innerWidth === 'number' ? window.innerWidth : 1024) < 640;

    document.body.classList.toggle('dashboard-mobile-stacked', isDashboard && isMobile);
    // Phones: the stats card sits with the legend at the bottom; elsewhere under the toolbar
    const stats = byId('map-stats-card');
    const slot = byId('map-bottom-stats-slot');
    const controls = byId('dashboard-header-controls');
    if (stats && slot && controls) {
      if (isMobile && stats.parentElement !== slot) slot.appendChild(stats);
      if (!isMobile && stats.parentElement === slot) controls.insertAdjacentElement('afterend', stats);
    }
    document.body.classList.toggle('overflow-hidden', isDashboard && !isMobile);
    document.body.classList.toggle('min-h-screen', !isDashboard || isMobile);
  } catch (err) {
    console.warn('syncBodyScrollMode guard:', err);
  }
}

function syncModeAndViewVisibility() {
  try {
    const dashSection = byId('mode-dashboard');
    const auditSection = byId('mode-audit');
    const dashControls = byId('dashboard-header-controls');
    const dashBtn = byId('mode-btn-dashboard');
    const auditBtn = byId('mode-btn-audit');
    const savedHeaderBtn = byId('mode-btn-saved');
    const analyticsHeaderBtn = byId('mode-btn-analytics');

    const isDashboard = appMode === 'dashboard';
    const isEditingEntry = !isDashboard && currentView === 'audit' && Boolean(currentSession?.isEditingSavedEntry);
    const isSubmissionsCluster = !isDashboard && (currentView === 'saved' || isEditingEntry);
    const isAnalysis = !isDashboard && currentView === 'analytics';

    if (dashSection) dashSection.classList.toggle('hidden', !isDashboard);
    if (auditSection) auditSection.classList.toggle('hidden', isDashboard);
    if (dashControls) dashControls.classList.toggle('hidden', !isDashboard);

    syncBodyScrollMode();
    renderHeaderAccountButton();

    const isAuditTab = !isDashboard && currentView === 'audit' && !isEditingEntry;
    const isAccount = !isDashboard && currentView === 'account';
    const setTab = (el, active, base) => { if (el) { el.className = base + (active ? ' is-active' : ''); if (active) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); } };
    setTab(dashBtn, isDashboard, 'nav-tab');
    setTab(auditBtn, isAuditTab, 'nav-tab');
    setTab(savedHeaderBtn, isSubmissionsCluster, 'nav-tab');
    setTab(analyticsHeaderBtn, isAnalysis, 'nav-tab');
    // Menu items for About and Leaderboard, and the menu button itself, show where you are
    const onAbout = !isDashboard && ['about', 'privacy', 'terms'].includes(currentView);
    const onLb = !isDashboard && (currentView === 'leaderboard' || currentView === 'saved');
    renderLbTabs();
    setTab(byId('header-info-btn'), onAbout, 'hm-item');
    setTab(byId('mode-btn-leaderboard'), onLb, 'nav-tab');
    setTab(byId('header-lb-btn'), onLb, '');
    byId('header-menu-btn')?.classList.toggle('is-active', onAbout);
    // phone bottom bar
    setTab(byId('bn-map'), isDashboard, 'bn-item');
    setTab(byId('bn-saved'), isSubmissionsCluster, 'bn-item');
    setTab(byId('bn-add'), isAuditTab, 'bn-item bn-add');
    setTab(byId('bn-analytics'), isAnalysis, 'bn-item');
    setTab(byId('bn-account'), isAccount || (!isDashboard && currentView === 'admin'), 'bn-item');

    const validViews = ['audit', 'analytics', 'saved', 'account', 'about', 'privacy', 'terms', 'leaderboard', 'admin'];
    const viewMap = {
      admin: byId('view-admin'),
      leaderboard: byId('view-leaderboard'),
      audit: byId('view-audit'),
      analytics: byId('view-analytics'),
      saved: byId('view-saved'),
      account: byId('view-account'),
      about: byId('view-about'),
      privacy: byId('view-privacy'),
      terms: byId('view-terms')
    };

    validViews.forEach(v => {
      if (viewMap[v]) viewMap[v].classList.toggle('hidden', v !== currentView);
    });

    syncOverlayBackdropLock();
  } catch (err) {
    surfaceRuntimeError('Mode & View Sync', err);
  }
}

function switchAppMode(targetMode) {
  try {
    appMode = targetMode === 'audit' ? 'audit' : 'dashboard';
    const isDashboard = appMode === 'dashboard';

    if (!isDashboard) {
      currentView = 'audit';
      if (currentSession?.isEditingSavedEntry) {
        currentSession = createBlankSession();
        roadSourceMode = 'new';
        showExistingPicker = false;
      }
    }

    syncModeAndViewVisibility();

    if (isDashboard) {
      setTimeout(() => {
        try {
          if (leafletMap) {
            leafletMap.invalidateSize();
            applyFiltersAndRender();
          } else {
            renderDashboardFallbackCanvas();
          }
        } catch (err) {
          surfaceRuntimeError('Map Dashboard Switch', err);
        }
      }, 40);
    } else {
      renderFieldAuditView();
      setTimeout(() => {
        try {
          if (leafletMapInstance) {
            leafletMapInstance.invalidateSize();
          } else {
            syncAuditMapOverlays(false);
          }
        } catch (err) {
          surfaceRuntimeError('Audit Map Switch', err);
        }
      }, 50);
    }
  } catch (err) {
    surfaceRuntimeError('Switch App Mode', err);
  }
}

function openSavedTabFromHeader() {
  try {
    currentView = 'saved';
    if (appMode !== 'audit') {
      appMode = 'audit';
    }
    syncModeAndViewVisibility();
    syncExportDataPanelState();
    renderSavedRoadsView();
    renderAuthUiState();
  } catch (err) {
    surfaceRuntimeError('Open Submissions Tab', err);
  }
}

// Blank rating session for an existing road: road details, location and route are pre-filled
// and locked; only timing slot, parameter scores/notes and reviewer name are editable.
function buildRatingSessionForSegment(seg, bypassPicker) {
  return createBlankSession({
    roadId: seg.roadId,
    isExistingRoad: true,
    isRatingExistingRoad: true,
    bypassExistingPicker: Boolean(bypassPicker),
    roadName: seg.roadName,
    locality: seg.locality,
    zoning: seg.zoning,
    density: seg.density,
    roadSize: seg.roadSize,
    auditDate: getTodayIsoDate(),
    stretchNotes: seg.stretchNotes || '',
    pathCoords: seg.pathCoords,
    reviewerName: ''
  });
}

function addRatingForRoadFromInspector(segId) {
  if (typeof setRateKind === 'function') setRateKind('street');
  try {
    const seg = (allSegments || []).find(s => s.id === segId);
    if (!seg) return;

    // "Rate this road": blank rating form. Road details, location and map route are
    // pre-filled and locked; only the timing slot, parameter scores/notes and reviewer are editable.
    waypointPlacementPaused = false;
    roadSourceMode = 'existing';
    showExistingPicker = false;
    currentSession = buildRatingSessionForSegment(seg, true);

    hideSubmitFeedbackCard();
    appMode = 'audit';
    currentView = 'audit';
    syncModeAndViewVisibility();
    renderFieldAuditView();
    showBanner(`Rating "${seg.roadName}". Road details and route are locked — set the audit date and timing slot, then score the parameters.`, 'info', 4500);
    setTimeout(() => {
      if (leafletMapInstance) {
        try { leafletMapInstance.invalidateSize(); } catch (_) {}
      }
    }, 50);
  } catch (err) {
    surfaceRuntimeError('Add Rating for Road', err);
  }
}

// =======================================================================
// 10. DASHBOARD MAP (WITH RESILIENT CANVAS FALLBACK), POPUP & INSPECTOR
// =======================================================================

let leafletMap = null;
let baseTileLayer = null;
let isSatelliteBasemap = false;
let segmentLayersGroup = null;
let layerBySegmentId = new Map();
const popupPartIndexBySeg = new Map();   // which part of a road was last tapped (for its popup)
let dashboardFallbackCanvas = null;

let allSegments = [];
let filteredSegments = [];
let selectedSegmentId = null;
let inspectorOpen = (typeof window.innerWidth === 'number' ? window.innerWidth : 1024) >= 640;

// Street map: OpenStreetMap's standard tiles (real detail up to zoom 19, enlarged beyond that).
// Satellite stays on Esri, which OpenStreetMap doesn't offer.
const STREET_NATIVE_MAX_ZOOM = 19;
const REPORT_MAX_ZOOM = 17; // report-card maps: a stretch up to 1 km fits at this zoom or below
const SATELLITE_NATIVE_MAX_ZOOM = 19;
const MAP_MAX_ZOOM = 20;

const TILE_CONFIGS = {
  street: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    maxNativeZoom: STREET_NATIVE_MAX_ZOOM
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Maxar, Earthstar Geographics',
    maxNativeZoom: SATELLITE_NATIVE_MAX_ZOOM
  }
};

// Leaflet options for a base map: real tiles up to the native level, enlarged after that
function baseTileOptions(cfg, extra = {}) {
  return { maxZoom: MAP_MAX_ZOOM, maxNativeZoom: cfg.maxNativeZoom || STREET_NATIVE_MAX_ZOOM, attribution: cfg.attribution, ...extra };
}

function renderDashboardFallbackCanvas() {
  try {
    const container = byId('road-audit-map');
    if (!container) return;
    if (leafletMap) return;

    if (!dashboardFallbackCanvas || !container.contains(dashboardFallbackCanvas)) {
      container.innerHTML = '';
      const canvas = document.createElement('canvas');
      canvas.className = 'w-full h-full block';
      container.appendChild(canvas);
      dashboardFallbackCanvas = canvas;
    }

    const rect = container.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width || container.clientWidth || 800));
    const h = Math.max(240, Math.round(rect.height || container.clientHeight || 500));
    const dpr = Math.min((typeof window.devicePixelRatio === 'number' ? window.devicePixelRatio : 1), 2);
    dashboardFallbackCanvas.width = Math.round(w * dpr);
    dashboardFallbackCanvas.height = Math.round(h * dpr);

    const ctx = dashboardFallbackCanvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = isSatelliteBasemap ? '#1E293B' : '#EEF2F6';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = isSatelliteBasemap ? 'rgba(255,255,255,0.08)' : 'rgba(20,24,31,0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += 48) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 0; y <= h; y += 48) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    const pad = 44;
    const spanLng = Math.max(0.05, MMR_BOUNDS.maxLng - MMR_BOUNDS.minLng);
    const spanLat = Math.max(0.05, MMR_BOUNDS.maxLat - MMR_BOUNDS.minLat);

    const toScreen = pt => {
      const nx = (pt.lng - MMR_BOUNDS.minLng) / spanLng;
      const ny = 1 - (pt.lat - MMR_BOUNDS.minLat) / spanLat;
      return {
        x: pad + nx * Math.max(40, w - pad * 2),
        y: pad + ny * Math.max(40, h - pad * 2)
      };
    };

    ctx.beginPath();
    MMR_POLYGON.forEach(([lat, lng], idx) => {
      const p = toScreen({ lat, lng });
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.strokeStyle = '#D97706';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);

    const slotFilter = byId('timing-filter-select')?.value || 'all';
    (filteredSegments || []).forEach(seg => {
      if (!seg || !Array.isArray(seg.pathCoords) || seg.pathCoords.length < 2) return;
      const score = getActiveScoreForSegment(seg, slotFilter);
      const color = scoreToColorHex(score);
      const isSel = seg.id === selectedSegmentId;
      const pts = seg.pathCoords.map(toScreen);
      const extraScreens = (seg.extraPaths || []).map(p => p.map(toScreen));
      const traceAll = () => [pts, ...extraScreens].forEach(line => line.forEach((p, idx) => idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));

      if (isSel) {
        ctx.beginPath();
        traceAll();
        ctx.strokeStyle = 'rgba(253, 199, 0, 0.75)';
        ctx.lineWidth = 11;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      if (Array.isArray(seg.parts) && seg.parts.length) {
        seg.parts.forEach(part => {
          const ps = part.latlngs.map(toScreen);
          ctx.beginPath();
          ps.forEach((p, idx) => idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
          ctx.strokeStyle = scoreToColorHex(getActiveScoreForPart(part, seg, slotFilter));
          ctx.lineWidth = isSel ? 6 : 4.5;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke();
        });
        return;
      }
      ctx.beginPath();
      traceAll();
      ctx.strokeStyle = color;
      ctx.lineWidth = isSel ? 6 : 4.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    });

    ctx.restore();
  } catch (err) {
    console.warn('renderDashboardFallbackCanvas guard:', err);
  }
}

function initDashboardMap() {
  const mapEl = byId('road-audit-map');
  if (!mapEl) return;

  try {
    if (window.L && typeof window.L.map === 'function') {
      leafletMap = window.L.map('road-audit-map', {
        center: [19.076, 72.855],
        zoom: 12,
        zoomControl: false
      });
      window.L.control.zoom({ position: 'bottomright' }).addTo(leafletMap);

      setBasemapLayer(false);
      segmentLayersGroup = window.L.layerGroup().addTo(leafletMap);
      // Short road parts are left out when zoomed out (they showed as blobs), so redraw after each
      // zoom, except while a popup is open (redrawing would close it)
      leafletMap.on('zoomend', () => {
        if (leafletMap._popup && leafletMap.hasLayer(leafletMap._popup)) return;
        renderPolylinesOnMap(byId('timing-filter-select')?.value || 'all');
      });
    } else {
      leafletMap = null;
      renderDashboardFallbackCanvas();
    }
  } catch (err) {
    leafletMap = null;
    renderDashboardFallbackCanvas();
    showToast(`Map library fallback active (${err?.message || 'offline'}).`, 'info');
  }

  try {
    window.addEventListener('resize', () => {
      syncBodyScrollMode();
      if (appMode === 'dashboard') {
        if (leafletMap) {
          try { leafletMap.invalidateSize(); } catch (_) {}
        } else {
          renderDashboardFallbackCanvas();
        }
      }
    });
  } catch (_) {}
}

function setBasemapLayer(satellite) {
  isSatelliteBasemap = Boolean(satellite);

  if (baseTileLayer && leafletMap) {
    try { leafletMap.removeLayer(baseTileLayer); } catch (_) {}
    baseTileLayer = null;
  }
  const cfg = isSatelliteBasemap ? TILE_CONFIGS.satellite : TILE_CONFIGS.street;
  if (leafletMap && window.L) {
    try {
      baseTileLayer = window.L.tileLayer(cfg.url, baseTileOptions(cfg)).addTo(leafletMap);
    } catch (_) {}
  }

  setElText('map-basemap-emoji', isSatelliteBasemap ? '🌍' : '🌏︎');
  setElText('map-basemap-label', isSatelliteBasemap ? 'Satellite' : 'Street');

  if (leafletMap) {
    setTimeout(() => {
      try { leafletMap.invalidateSize(); } catch (_) {}
    }, 30);
  } else {
    renderDashboardFallbackCanvas();
  }
}

function toggleBasemap() {
  setBasemapLayer(!isSatelliteBasemap);
}

// Layers that mark the selected road and the stretch shown in its popup
let selectedHaloLayers = [], selectedRoadLayer = null, stretchHighlightLayers = [];
function clearStretchHighlight() {
  stretchHighlightLayers.forEach(l => { try { segmentLayersGroup.removeLayer(l); } catch (_) {} });
  stretchHighlightLayers = [];
}

function confidenceStyle(item, isSelected) {
  const base = { weight: isSelected ? 7 : 5.5, opacity: 0.94, dashArray: null };
  if (!item) return base;
  if (item.stale) return { ...base, color: '#9CA3AF', opacity: 0.75, dashArray: '2 9', weight: isSelected ? 6 : 4.5 };
  const one = (item.ratingCount ?? item.currentCount) === 1;
  return { ...base, opacity: item.faded ? 0.45 : 0.94, dashArray: one ? '10 7' : null };
}

// Below this zoom, road parts too short to see are merged into their neighbours' drawing
const PART_DETAIL_ZOOM = 16;
const MIN_PART_PIXELS = 14;

// On-screen length of a road part, in pixels at the current zoom
function partPixelLength(latlngs) {
  if (!leafletMap || !Array.isArray(latlngs) || latlngs.length < 2) return 0;
  let len = 0;
  for (let i = 1; i < latlngs.length; i++) {
    const a = leafletMap.latLngToLayerPoint([latlngs[i - 1].lat, latlngs[i - 1].lng]);
    const b = leafletMap.latLngToLayerPoint([latlngs[i].lat, latlngs[i].lng]);
    len += a.distanceTo(b);
  }
  return len;
}

// Side lines are drawn a few pixels to each side of the route. On a bend, points closer together
// than that offset make the inner line fold back into a small loop, so thin the points to what
// the current zoom can show before offsetting.
function thinForOffset(coords, offsetPx) {
  if (!leafletMap || !window.L || !Array.isArray(coords) || coords.length < 3) return coords;
  try {
    const pts = coords.map(c => leafletMap.latLngToLayerPoint(c));
    const simple = window.L.LineUtil.simplify(pts, 1);
    const minGap = Math.max(6, Math.abs(offsetPx) * 2.5);
    const kept = [simple[0]];
    for (let i = 1; i < simple.length - 1; i++) {
      if (simple[i].distanceTo(kept[kept.length - 1]) >= minGap) kept.push(simple[i]);
    }
    const last = simple[simple.length - 1];
    if (kept.length > 1 && last.distanceTo(kept[kept.length - 1]) < minGap) kept.pop();
    kept.push(last);
    return kept.map(p => { const ll = leafletMap.layerPointToLatLng(p); return [ll.lat, ll.lng]; });
  } catch (_) { return coords; }
}

function sideLineStyle(part, key, isSelected) {
  const side = part && part[key];
  const base = confidenceStyle(part, isSelected);
  const w = isSelected ? 4.2 : 3.4;
  return { ...base, color: side && hasRecordedScore(side.median) ? scoreToColorHex(side.median) : '#9CA3AF',
           weight: w, dashArray: side && hasRecordedScore(side.median) ? base.dashArray : '2 6', _offset: w / 2 + 2.2 };
}

function getActiveScoreForPart(part, seg, slotFilter) {
  if (!part) return getActiveScoreForSegment(seg, slotFilter);
  if (!slotFilter || slotFilter === 'all') return part.median ?? getActiveScoreForSegment(seg, slotFilter);
  const v = part.slotMedians?.[slotFilter];
  return v !== undefined && v !== null ? v : (part.median ?? null);
}

function getActiveScoreForSegment(seg, slotFilter) {
  if (!seg) return null;
  if (!slotFilter || slotFilter === 'all') return seg.overallMedian ?? null;
  const slotMed = seg.slotMedians?.[slotFilter];
  return slotMed !== undefined && slotMed !== null ? slotMed : (seg.overallMedian ?? null);
}

function syncSearchInputs(src) {
  const main = byId('search-road-input');
  const menu = byId('search-road-input-menu');
  const v = src ? src.value : '';
  if (main && main !== src) main.value = v;
  if (menu && menu !== src) menu.value = v;
  applyFiltersAndRender();
}

// Small dot on the hamburger when a hidden filter (slot / score, or search on small screens) is active
function updateFilterIndicator() {
  const dot = byId('filter-active-dot');
  const btn = byId('filter-menu-btn');
  if (!dot || !btn) return;
  const slot = byId('timing-filter-select')?.value || 'all';
  const score = byId('score-filter-select')?.value || 'all';
  const query = (byId('search-road-input')?.value || '').trim();
  const narrow = (typeof window.innerWidth === 'number' ? window.innerWidth : 1024) < 1024;
  const active = slot !== 'all' || score !== 'all' || (narrow && query.length > 0);
  dot.classList.toggle('hidden', !active);
  const open = btn.getAttribute('aria-expanded') === 'true';
  const base = open ? 'Close filters menu' : 'Open filters menu';
  btn.setAttribute('aria-label', active ? `${base} (filters active)` : base);
  btn.title = active ? 'Filters (active)' : 'Filters';
}
window.addEventListener('resize', () => { try { updateFilterIndicator(); } catch (_) {} });

function applyFiltersAndRender() {
  try {
    updateFilterIndicator();
    const searchQuery = (byId('search-road-input')?.value || '').trim().toLowerCase();
    const slotFilter = byId('timing-filter-select')?.value || 'all';
    const scoreFilter = byId('score-filter-select')?.value || 'all';

    const sourceList = Array.isArray(allSegments) ? allSegments : [];
    filteredSegments = sourceList.filter(seg => {
      if (!seg) return false;
      if (searchQuery) {
        const hay = `${seg.roadName || ''} ${seg.locality || ''} ${seg.zoning || ''} ${seg.density || ''} ${seg.roadId ?? ''}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      const score = getActiveScoreForSegment(seg, slotFilter);
      if (scoreFilter === 'good' && !(score !== null && score >= 70)) return false;
      if (scoreFilter === 'moderate' && !(score !== null && score >= 40 && score < 70)) return false;
      if (scoreFilter === 'poor' && !(score !== null && score < 40)) return false;
      return true;
    });

    renderSegmentSidebarList(slotFilter);
    renderPolylinesOnMap(slotFilter);
    if (typeof renderJunctionLayer === 'function') renderJunctionLayer();
    updateSummaryStats(slotFilter);

    if (selectedSegmentId) {
      const stillExists = filteredSegments.some(s => s.id === selectedSegmentId);
      if (stillExists) {
        renderInspectorForSegment(selectedSegmentId, slotFilter);
      } else if (filteredSegments.length > 0) {
        selectSegment(filteredSegments[0].id, false);
      } else {
        selectedSegmentId = null;
        renderEmptyInspector();
      }
    } else if (filteredSegments.length > 0) {
      selectSegment(filteredSegments[0].id, false);
    } else {
      renderEmptyInspector();
    }
  } catch (err) {
    surfaceRuntimeError('Filter & Render Dashboard', err);
  }
}

// The map's list shows roads or junctions
let segmentListKind = 'roads';
// The small arrows beside the list title switch between roads and junctions
function cycleSegmentListKind(step) {
  setSegmentListKind(segmentListKind === 'roads' ? 'junctions' : 'roads');
}

function setSegmentListKind(kind) {
  segmentListKind = kind === 'junctions' ? 'junctions' : 'roads';
  if (segmentListCollapsed) { segmentListCollapsed = false; applySegmentListCollapsed(); }
  renderSegmentSidebarList(byId('timing-filter-select')?.value || 'all');
}

function visibleJunctionsForList() {
  const q = (byId('search-road-input')?.value || '').trim().toLowerCase();
  return (typeof allJunctions !== 'undefined' ? allJunctions : []).filter(j => !q || j.name.toLowerCase().includes(q));
}

function renderJunctionSidebarList() {
  const listEl = byId('dashboard-segment-list');
  const list = visibleJunctionsForList().slice().sort((a, b) => a.name.localeCompare(b.name));
  setElText('segment-list-count-label', String(list.length));
  if (!listEl) return;
  if (!list.length) {
    listEl.innerHTML = `<div class="text-[11px] text-audit-muted px-1.5 py-1">${(typeof allJunctions !== 'undefined' && allJunctions.length) ? 'No junctions match the current search.' : 'No junctions rated yet.'}</div>`;
    return;
  }
  listEl.innerHTML = list.map(jn => {
    const sel = selectedJunctionId === jn.junctionId;
    const color = jn.stale ? '#9CA3AF' : scoreToColorHex(jn.median);
    return `
      <button type="button" onclick="openJunctionFromList(${jn.junctionId})"
        class="w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 transition ${sel ? 'bg-audit-accentSoft border border-audit-accent font-bold text-audit-ink' : 'hover:bg-gray-100 text-audit-slate border border-transparent'}">
        <span class="flex items-center gap-1.5 min-w-0">${junctionIconHtml(color, jn.stale).replace('jn-icon', 'jn-icon jn-legend')}<span class="truncate text-xs">${escapeHtml(jn.name)}</span></span>
        <span class="font-extrabold text-[11px] tabular-nums shrink-0" style="color:${scoreToColorHex(jn.median)}">${jn.median !== null ? jn.median.toFixed(1) : '—'}</span>
      </button>`;
  }).join('');
}

// From the list: zoom to the junction and show it in the sidebar, like a road from the list
function openJunctionFromList(junctionId) {
  const jn = allJunctions.find(x => x.junctionId === Number(junctionId));
  if (!jn) return;
  if (leafletMap) leafletMap.setView([jn.point.lat, jn.point.lng], Math.max(leafletMap.getZoom(), 16));
  openInspectorForJunction(jn.junctionId);
}

function renderSegmentSidebarList(slotFilter) {
  const listEl = byId('dashboard-segment-list');
  // the Roads / Junctions switch
  const nJn = visibleJunctionsForList().length;
  setElText('segment-list-title', segmentListKind === 'junctions' ? 'Junctions' : 'Road Segments');
  const other = segmentListKind === 'junctions' ? `Show road segments (${filteredSegments.length})` : `Show junctions (${nJn})`;
  ['list-kind-prev', 'list-kind-next'].forEach(id => { const b = byId(id); if (b) { b.title = other; b.setAttribute('aria-label', other); } });
  if (segmentListKind === 'junctions') { renderJunctionSidebarList(); return; }
  setElText('segment-list-count-label', isInitialDataLoading ? '…' : String(filteredSegments.length));
  if (!listEl) return;

  if (isInitialDataLoading) {
    listEl.innerHTML = `<div class="text-[11px] text-audit-muted px-1.5 py-1 flex items-center gap-2"><span class="sw-spinner" style="width:12px;height:12px;border-width:2px"></span>Loading road segments…</div>`;
    return;
  }

  if (filteredSegments.length === 0) {
    listEl.innerHTML = `<div class="text-[11px] text-audit-muted px-1.5 py-1">No road segments match the current filter.</div>`;
    return;
  }

  listEl.innerHTML = filteredSegments.map(seg => {
    const score = getActiveScoreForSegment(seg, slotFilter);
    const color = scoreToColorHex(score);
    const isSelected = seg.id === selectedSegmentId && selectedJunctionId === null;
    return `
      <button type="button" onclick="openInspectorForSegment('${escapeAttr(seg.id)}')"
        class="w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 transition ${
          isSelected
            ? 'bg-audit-accentSoft border border-audit-accent font-bold text-audit-ink'
            : 'hover:bg-gray-100 text-audit-slate border border-transparent'
        }">
        <span class="truncate text-xs">${escapeHtml(seg.roadName)}</span>
        <span class="font-extrabold text-[11px] tabular-nums shrink-0" style="color:${color}">
          ${score !== null ? score.toFixed(1) : '—'}
        </span>
      </button>
    `;
  }).join('');
}

function renderPolylinesOnMap(slotFilter) {
  if (!segmentLayersGroup || !window.L || !leafletMap) {
    renderDashboardFallbackCanvas();
    return;
  }
  try {
    segmentLayersGroup.clearLayers();
    layerBySegmentId.clear();

    selectedHaloLayers = []; selectedRoadLayer = null; stretchHighlightLayers = [];
    filteredSegments.forEach(seg => {
      if (!seg || !Array.isArray(seg.pathCoords) || seg.pathCoords.length < 2) return;
      const score = getActiveScoreForSegment(seg, slotFilter);
      const color = scoreToColorHex(score);
      // only one thing is highlighted at a time: a selected junction takes it from the road
      const isSelected = seg.id === selectedSegmentId && selectedJunctionId === null;

      const displayCoords = seg.pathCoords.length >= 3 ? buildSmoothCurve(seg.pathCoords, 14) : seg.pathCoords;
      const mainLatLngs = displayCoords.map(pt => [pt.lat, pt.lng]);
      if (mainLatLngs.length < 2) return;
      const extraLatLngs = (seg.extraPaths || []).map(p => p.map(pt => [pt.lat, pt.lng])).filter(p => p.length >= 2);
      const latLngs = extraLatLngs.length ? [mainLatLngs, ...extraLatLngs] : mainLatLngs;

      if (isSelected) {
        // Selected road: a white band under the coloured line, with a faint dark edge so it shows on light maps
        const edge = window.L.polyline(latLngs, { color: '#14181F', weight: 16, opacity: 0.35, lineCap: 'round', lineJoin: 'round', interactive: false });
        const halo = window.L.polyline(latLngs, { color: '#FFFFFF', weight: 14, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false });
        segmentLayersGroup.addLayer(edge);
        segmentLayersGroup.addLayer(halo);
        selectedHaloLayers = [edge, halo];
      }

      // One road, drawn as parts coloured by the ratings that cover each part
      const parts = Array.isArray(seg.parts) && seg.parts.length ? seg.parts : null;
      const canOffset = Boolean(window.L.Polyline && window.L.Polyline.prototype.setOffset);
      // Zoomed out: skip parts only a few pixels long, and use flat line ends between parts,
      // so joins don't pile up into round blobs (the road's two outer ends stay round)
      const zoomedOut = leafletMap.getZoom() < PART_DETAIL_ZOOM;
      const capFor = idx => (parts && parts.length > 1 && idx !== 0 && idx !== parts.length - 1) ? 'butt' : 'round';
      const pieceLayers = parts
        ? parts.flatMap((part, idx) => {
            if (zoomedOut && parts.length > 1 && partPixelLength(part.latlngs) < MIN_PART_PIXELS) return [];
            const coords = part.latlngs.map(p => [p.lat, p.lng]);
            // Rated by side: one thin line for each footpath, coloured by its own score. Only when
            // zoomed in: zoomed out, the two lines and their round ends looked like a loop
            if (part.hasSides && canOffset && !zoomedOut && !part.stale && (!slotFilter || slotFilter === 'all')) {
              return [['sideLeft', -1], ['sideRight', 1]].map(([key, sign]) => {
                const st = sideLineStyle(part, key, isSelected);
                const pl = window.L.polyline(thinForOffset(coords, st._offset), { lineCap: capFor(idx), lineJoin: 'round', ...st, offset: sign * st._offset });
                pl._sowPartIndex = idx; pl._sowSideKey = key;
                return pl;
              });
            }
            const pl = window.L.polyline(coords, {
              color: scoreToColorHex(getActiveScoreForPart(part, seg, slotFilter)),
              lineCap: capFor(idx), lineJoin: 'round',
              ...confidenceStyle(part, isSelected)
            });
            pl._sowPartIndex = idx;
            return [pl];
          })
        : [window.L.polyline(latLngs, { color, lineCap: 'round', lineJoin: 'round', ...confidenceStyle(seg, isSelected) })];
      // every part too short to show at this zoom: draw the road as one line
      if (!pieceLayers.length) pieceLayers.push(window.L.polyline(latLngs, { color, lineCap: 'round', lineJoin: 'round', ...confidenceStyle(seg, isSelected) }));
      const polyline = window.L.featureGroup(pieceLayers);

      polyline.bindPopup(() => buildPopupHtml(seg, slotFilter, parts ? parts[popupPartIndexBySeg.get(seg.id) ?? 0] : null), { maxWidth: 300, minWidth: 256, autoPan: true });
      polyline.on('click', e => { if (e.layer && Number.isInteger(e.layer._sowPartIndex)) popupPartIndexBySeg.set(seg.id, e.layer._sowPartIndex); });

      polyline.on('dblclick', e => {
        if (window.L && window.L.DomEvent) window.L.DomEvent.stopPropagation(e);
      });

      polyline.on('mouseover', () => {
        if (seg.id !== selectedSegmentId) polyline.setStyle({ weight: 7.5, opacity: 1 });
      });

      polyline.on('mouseout', () => {
        if (seg.id === selectedSegmentId) return;
        polyline.eachLayer(l => l.setStyle(l._sowSideKey ? sideLineStyle(parts[l._sowPartIndex], l._sowSideKey, false) : confidenceStyle(parts ? parts[l._sowPartIndex] : seg, false)));
      });

      polyline.on('click', e => {
        dismissRoadTapHint();
        if (window.L && window.L.DomEvent) window.L.DomEvent.stopPropagation(e);
        // Desktop double-click (two clicks on the same road within 450 ms): open the inspector.
        // Detected by hand because the first click redraws the lines, which can swallow the browser's dblclick.
        const now = Date.now();
        selectedJunctionId = null;
        const isDoubleClick = lastRoadClick.id === seg.id && now - lastRoadClick.at < 450;
        lastRoadClick = { id: seg.id, at: isDoubleClick ? 0 : now };
        if (!isInspectorDrawerMode() && isDoubleClick) {
          // keep the map from zooming in on the same double-click
          if (leafletMap && leafletMap.doubleClickZoom) {
            leafletMap.doubleClickZoom.disable();
            setTimeout(() => { try { leafletMap.doubleClickZoom.enable(); } catch (_) {} }, 500);
          }
          leafletMap?.closePopup();
          inspectorOpen = true;
          selectSegment(seg.id, false);
          updateInspectorVisibility();
          const content = byId('inspector-content');
          if (content) content.scrollTop = 0;
          return;
        }
        if (isInspectorDrawerMode()) {
          // Phones: slide the inspector in with this road's details instead of a small popup
          polyline.closePopup();
          inspectorOpen = true;
          selectSegment(seg.id, false);
          updateInspectorVisibility();
          const content = byId('inspector-content');
          if (content) content.scrollTop = 0;
          return;
        }
        selectSegment(seg.id, false);
        // selectSegment redraws the lines, so open the popup on the freshly drawn one
        const freshLine = layerBySegmentId.get(seg.id) || polyline;
        freshLine.openPopup(e.latlng);
      });

      segmentLayersGroup.addLayer(polyline);
      layerBySegmentId.set(seg.id, polyline);
      if (isSelected) selectedRoadLayer = polyline;
      // The stretch shown in the popup gets its own black outline while the popup is open
      if (parts && parts.length > 1) {
        polyline.on('popupopen', () => {
          clearStretchHighlight();
          const p = parts[popupPartIndexBySeg.get(seg.id) ?? 0];
          if (!p || !Array.isArray(p.latlngs) || p.latlngs.length < 2) return;
          const ll = p.latlngs.map(q => [q.lat, q.lng]);
          // the stretch in the popup: a black band, against the white band of the rest of the road
          stretchHighlightLayers = [
            window.L.polyline(ll, { color: '#14181F', weight: 18, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false })
          ];
          stretchHighlightLayers.forEach(l => segmentLayersGroup.addLayer(l));
          polyline.bringToFront();
        });
        polyline.on('popupclose', clearStretchHighlight);
      }
    });
    // The selected road sits above the others so its border is not hidden
    selectedHaloLayers.forEach(l => l.bringToFront());
    if (selectedRoadLayer) selectedRoadLayer.bringToFront();
  } catch (_) {
    renderDashboardFallbackCanvas();
  }
}

function sidePopupHtml(part) {
  if (!part || !part.hasSides || part.sidesFromWhole) return '';
  const row = side => {
    const v = side && hasRecordedScore(side.median) ? Number(side.median) : null;
    const name = side && SIDE_CHIP[side.code] ? `Footpath ${SIDE_CHIP[side.code].toLowerCase()}` : 'Other footpath';
    return `<div class="flex items-center justify-between gap-3 text-[11px]"><span class="font-semibold text-audit-slate">${escapeHtml(name)}</span>
      <span class="font-extrabold tabular-nums" style="color:${scoreToColorHex(v)}">${v !== null ? v.toFixed(1) : 'Not rated'}</span></div>`;
  };
  return `<div class="rounded-lg bg-white border border-gray-200 px-2.5 py-1.5 space-y-1">
      <div class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">By side</div>
      ${row(part.sideLeft)}${row(part.sideRight)}
    </div>`;
}

function buildPopupHtml(seg, slotFilter, part = null) {
  const score = getActiveScoreForSegment(seg, slotFilter);
  const color = scoreToColorHex(score);
  const formattedScore = score !== null ? `${score.toFixed(1)} / 100` : 'Unscored';
  const showPart = part && Array.isArray(seg.parts) && seg.parts.length > 1;
  const partScore = showPart ? getActiveScoreForPart(part, seg, slotFilter) : null;
  // A stretch is shown: its score gets the coloured bar, the whole road a plain line under it
  const partHtml = showPart ? `
      ${scoreRowHtml(`This stretch · ${part.lengthMeters} m · ${part.ratingCount} rating${part.ratingCount === 1 ? '' : 's'}`, partScore)}
      <div class="flex items-center justify-between gap-3 px-1 text-[11px] text-audit-slate">
        <span class="font-semibold">Whole road</span>
        <span class="font-bold tabular-nums text-audit-ink">${score !== null ? `${score.toFixed(1)} <span class="text-[10px] font-semibold text-audit-muted">/ 100</span>` : 'Unscored'}</span>
      </div>` : '';

  return `
    <div class="p-3.5 space-y-2 text-audit-ink" style="min-width:256px">
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">${escapeHtml(seg.locality)} · Road #${escapeHtml(seg.roadId)}</div>
          <div class="text-sm font-extrabold leading-snug">${escapeHtml(seg.roadName)}</div>
          <div class="text-[11px] text-audit-muted mt-0.5">${escapeHtml([normalizeZoningValue(seg.zoning), seg.density].filter(Boolean).join(' · '))}</div>
        </div>
      </div>

      ${showPart ? partHtml : scoreRowHtml('Median walkability score', score)}
      ${sidePopupHtml(part || (Array.isArray(seg.parts) && seg.parts.length === 1 ? seg.parts[0] : null))}

      <div class="flex items-center justify-between text-[11px] text-audit-muted tabular-nums">
        <span>${seg.submissionCount} rating${seg.submissionCount === 1 ? '' : 's'}${seg.lastRatedDate ? ` · last rated ${escapeHtml(formatReportDate(seg.lastRatedDate))}` : ''}</span>
        <span>${seg.lengthMeters ? `${seg.lengthMeters} m` : 'Segment'}</span>
      </div>
      ${freshnessNoteHtml(seg, showPart ? part : null)}

      <button type="button" onclick="openInspectorForSegment('${escapeAttr(seg.id)}')"
        class="w-full mt-1 py-1.5 px-3 rounded-lg bg-audit-ink hover:bg-gray-800 text-audit-accent text-xs font-extrabold transition">
        Inspect Full Breakdown →
      </button>
    </div>
  `;
}

let lastRoadClick = { id: null, at: 0 };

// ---- Road segment list: collapse / expand (remembered in this browser) ----
const SEGMENT_LIST_PREF_KEY = 'sow_segment_list_collapsed';
let segmentListCollapsed = false;
try { segmentListCollapsed = localStorage.getItem(SEGMENT_LIST_PREF_KEY) === '1'; } catch (_) {}

function applySegmentListCollapsed() {
  const list = byId('dashboard-segment-list');
  const btn = byId('segment-list-toggle');
  const chevron = byId('segment-list-chevron');
  if (list) list.classList.toggle('hidden', segmentListCollapsed);
  const head = byId('segment-list-head');
  if (head) ['pb-1.5', 'mb-1', 'border-b'].forEach(c => head.classList.toggle(c, !segmentListCollapsed));
  if (btn) btn.setAttribute('aria-expanded', segmentListCollapsed ? 'false' : 'true');
  if (chevron) chevron.style.transform = segmentListCollapsed ? 'rotate(-90deg)' : '';
}

function toggleSegmentList() {
  segmentListCollapsed = !segmentListCollapsed;
  try { localStorage.setItem(SEGMENT_LIST_PREF_KEY, segmentListCollapsed ? '1' : '0'); } catch (_) {}
  applySegmentListCollapsed();
}

let selectedJunctionId = null;

function openInspectorForSegment(segId) {
  dismissRoadTapHint();
  selectedJunctionId = null;
  inspectorOpen = true;
  updateInspectorVisibility();
  selectSegment(segId, true);
}

function selectSegment(segId, panToSegment = false) {
  const seg = (allSegments || []).find(s => s.id === segId);
  if (!seg) return;

  selectedSegmentId = segId;
  const slotFilter = byId('timing-filter-select')?.value || 'all';

  renderSegmentSidebarList(slotFilter);
  renderPolylinesOnMap(slotFilter);
  if (typeof renderJunctionLayer === 'function') renderJunctionLayer();
  renderInspectorForSegment(segId, slotFilter);

  if (panToSegment && leafletMap && window.L && Array.isArray(seg.pathCoords) && seg.pathCoords.length >= 2) {
    try {
      const bounds = window.L.latLngBounds(segmentLines(seg).flat().map(p => [p.lat, p.lng]));
      leafletMap.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
    } catch (_) {}
  }
}

function fitMapToAllSegments() {
  if (!leafletMap || !window.L) {
    renderDashboardFallbackCanvas();
    return;
  }
  const allPts = [];
  (filteredSegments || []).forEach(seg => {
    if (Array.isArray(seg?.pathCoords)) {
      segmentLines(seg).flat().forEach(pt => allPts.push([pt.lat, pt.lng]));
    }
  });
  try {
    if (allPts.length > 0) {
      leafletMap.fitBounds(window.L.latLngBounds(allPts), { padding: [45, 45], maxZoom: 15 });
    } else {
      leafletMap.fitBounds(window.L.latLngBounds(MMR_POLYGON), { padding: [30, 30], maxZoom: 12 });
    }
  } catch (_) {}
}

// ---- First visit: welcome card, then a "tap a road" hint on phones ----
const WELCOME_KEY = 'sow_welcome_seen';
const ROAD_HINT_KEY = 'sow_road_hint_done';

function storageFlag(key, set = false) {
  try {
    if (set) { localStorage.setItem(key, '1'); return true; }
    return localStorage.getItem(key) === '1';
  } catch (_) { return set ? false : false; }
}

function maybeShowWelcome() {
  if (storageFlag(WELCOME_KEY)) { maybeShowRoadTapHint(); return; }
  if (appMode !== 'dashboard' || isOverlayOpen()) return;
  byId('welcome-modal')?.classList.remove('hidden');
  syncOverlayBackdropLock();
  setTimeout(() => focusWithoutScroll(byId('welcome-start-btn')), 50);
}

function closeWelcome() {
  storageFlag(WELCOME_KEY, true);
  byId('welcome-modal')?.classList.add('hidden');
  syncOverlayBackdropLock();
  maybeShowRoadTapHint();
}

function maybeShowRoadTapHint() {
  const hint = byId('road-tap-hint');
  if (!hint || storageFlag(ROAD_HINT_KEY)) return;
  hint.classList.remove('hidden');
  hint.classList.add('flex');
}

function dismissRoadTapHint() {
  const hint = byId('road-tap-hint');
  if (!hint || hint.classList.contains('hidden')) return;
  hint.classList.add('hidden');
  hint.classList.remove('flex');
  storageFlag(ROAD_HINT_KEY, true);
}

// ---- Contextual hints ("i" buttons) ----
function hintIcon(text) {
  return `<button type="button" class="ctx-hint" data-hint="${escapeAttr(text)}" aria-label="What does this mean?" onclick="showCtxHint(event, this)">i</button>`;
}

let ctxHintAnchor = null;

function hideCtxHint() {
  const pop = byId('ctx-hint-pop');
  if (pop) pop.classList.add('hidden');
  if (ctxHintAnchor) ctxHintAnchor.setAttribute('aria-expanded', 'false');
  ctxHintAnchor = null;
}

function showCtxHint(e, btn) {
  if (e) { e.stopPropagation(); e.preventDefault(); }
  const pop = byId('ctx-hint-pop');
  if (!pop || !btn) return;
  if (ctxHintAnchor === btn) { hideCtxHint(); return; }
  hideCtxHint();
  pop.textContent = btn.getAttribute('data-hint') || '';
  pop.classList.remove('hidden');
  ctxHintAnchor = btn;
  btn.setAttribute('aria-expanded', 'true');
  const r = btn.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  const vw = window.innerWidth, vh = window.innerHeight;
  let left = Math.min(Math.max(8, r.left + r.width / 2 - pw / 2), vw - pw - 8);
  let top = r.bottom + 8;
  if (top + ph > vh - 8) top = Math.max(8, r.top - ph - 8);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

document.addEventListener('click', (e) => {
  if (!ctxHintAnchor) return;
  if (e.target.closest && (e.target.closest('#ctx-hint-pop') || e.target.closest('.ctx-hint'))) return;
  hideCtxHint();
}, true);
window.addEventListener('keydown', (e) => {
  // Escape closes just the hint, not the drawer or dialog behind it
  if (e.key === 'Escape' && ctxHintAnchor) { hideCtxHint(); e.stopImmediatePropagation(); e.preventDefault(); }
}, true);
window.addEventListener('scroll', () => { if (ctxHintAnchor) hideCtxHint(); }, true);
window.addEventListener('resize', () => { if (ctxHintAnchor) hideCtxHint(); });

function toggleStatsPill() {
  const card = byId('map-stats-card');
  if (!card || !document.body.classList.contains('dashboard-mobile-stacked')) return;
  const open = card.classList.toggle('is-expanded');
  card.setAttribute('aria-expanded', String(open));
}

function updateSummaryStats(slotFilter) {
  const countEl = byId('visible-segments-count');
  const cityMedEl = byId('city-median-score');

  if (countEl) countEl.textContent = isInitialDataLoading ? '…' : String(filteredSegments.length);
  setElText('visible-segments-label', !isInitialDataLoading && filteredSegments.length === 1 ? 'road' : 'roads');

  const scores = filteredSegments
    .map(s => getActiveScoreForSegment(s, slotFilter))
    .filter(v => v !== null && Number.isFinite(Number(v)));

  const cityMed = computeMedian(scores);
  if (cityMedEl) {
    cityMedEl.textContent = cityMed !== null ? `${cityMed.toFixed(1)}` : '—';
    cityMedEl.style.color = cityMed !== null ? scoreToColorHex(cityMed) : '#14181F';
  }
}

// Hamburger menu (Slot + Scores filters) in the navbar
function toggleFilterMenu(forceOpen) {
  const panel = byId('filter-menu-panel');
  const btn = byId('filter-menu-btn');
  if (!panel || !btn) return;
  const open = typeof forceOpen === 'boolean' ? forceOpen : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  updateFilterIndicator();
  if (open) {
    // move focus into the menu (first visible control)
    const els = Array.from(panel.querySelectorAll('input, select'));
    const target = els.find(el => el.getClientRects().length > 0) || els[0];
    focusWithoutScroll(target);
  }
}

function isFilterMenuOpen() {
  const panel = byId('filter-menu-panel');
  return Boolean(panel && !panel.classList.contains('hidden'));
}

document.addEventListener('click', (e) => {
  const wrap = byId('filter-menu-wrap');
  if (wrap && !wrap.contains(e.target)) toggleFilterMenu(false);
});
document.addEventListener('focusin', (e) => {
  const wrap = byId('filter-menu-wrap');
  if (wrap && isFilterMenuOpen() && !wrap.contains(e.target)) toggleFilterMenu(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!byId('welcome-modal')?.classList.contains('hidden')) { closeWelcome(); return; }
  if (isFilterMenuOpen()) {
    toggleFilterMenu(false);
    focusWithoutScroll(byId('filter-menu-btn'));
    return;
  }
  if (isInspectorDrawerMode() && inspectorOpen && !isOverlayOpen()) {
    inspectorOpen = false;
    updateInspectorVisibility();
  }
});

// Keep the map height in sync with the (responsive) navbar height
(function syncTopbarHeight() {
  const bar = byId('top-bar');
  if (!bar) return;
  const apply = () => document.documentElement.style.setProperty('--topbar-h', bar.offsetHeight + 'px');
  apply();
  window.addEventListener('resize', apply);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(apply).observe(bar);
})();

// Move focus without letting the browser scroll the page / map area to reveal the element
// (scrolling while the drawer is still sliding in is what made the background jump).
function focusWithoutScroll(el) {
  if (!el || typeof el.focus !== 'function') return;
  const sx = window.scrollX, sy = window.scrollY;
  const ws = byId('dashboard-workspace');
  const wl = ws ? ws.scrollLeft : 0;
  const wt = ws ? ws.scrollTop : 0;
  try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
  if (ws) { ws.scrollLeft = wl; ws.scrollTop = wt; }
  if (window.scrollX !== sx || window.scrollY !== sy) window.scrollTo(sx, sy);
}

function closeInspectorDrawer() {
  if (!inspectorOpen) return;
  inspectorOpen = false;
  updateInspectorVisibility();
}

function isInspectorDrawerMode() {
  return (typeof window.innerWidth === 'number' ? window.innerWidth : 1024) < 640;
}

function isOverlayOpen() {
  const ids = ['confirm-action-modal', 'weights-info-panel', 'flag-modal', 'welcome-modal'];
  return ids.some(id => {
    const el = byId(id);
    return Boolean(el && !el.classList.contains('hidden'));
  });
}

// Keep Tab inside the open phone drawer
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || !isInspectorDrawerMode() || !inspectorOpen || isOverlayOpen()) return;
  const sidebar = byId('inspector-sidebar');
  if (!sidebar || !sidebar.contains(document.activeElement)) return;
  const focusables = Array.from(sidebar.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter(el => !el.disabled && el.getClientRects().length > 0);
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    focusWithoutScroll(last);
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    focusWithoutScroll(first);
  }
});

let lastInspectorOpenState = null;

function toggleInspectorSidebar() {
  inspectorOpen = !inspectorOpen;
  updateInspectorVisibility();
}

function updateInspectorVisibility() {
  byId('dashboard-workspace')?.classList.toggle('inspector-open', Boolean(inspectorOpen));
  const sidebar = byId('inspector-sidebar');
  if (!sidebar) return;
  const toggleButton = byId('inspector-toggle-btn');
  if (toggleButton) {
    toggleButton.setAttribute('aria-expanded', inspectorOpen ? 'true' : 'false');
    toggleButton.setAttribute('aria-label', inspectorOpen ? 'Close road inspector menu' : 'Open road inspector menu');
  }
  const isMobile = (typeof window.innerWidth === 'number' ? window.innerWidth : 1024) < 640;
  if (isMobile) {
    sidebar.setAttribute('role', 'dialog');
    sidebar.setAttribute('aria-modal', inspectorOpen ? 'true' : 'false');
    sidebar.setAttribute('aria-label', 'Road inspector');
  } else {
    sidebar.removeAttribute('role');
    sidebar.removeAttribute('aria-modal');
    sidebar.removeAttribute('aria-label');
  }
  if (isMobile && lastInspectorOpenState !== null && lastInspectorOpenState !== inspectorOpen) {
    if (inspectorOpen) {
      // focus moves into the drawer (its close button)
      setTimeout(() => {
        const closeBtn = sidebar.querySelector('button[aria-label="Close inspector sidebar"]');
        if (closeBtn && inspectorOpen) focusWithoutScroll(closeBtn);
      }, 30);
    } else if (sidebar.contains(document.activeElement) || document.activeElement === document.body) {
      // focus returns to the button that opened it
      focusWithoutScroll(toggleButton);
    }
  }
  lastInspectorOpenState = inspectorOpen;
  const backdropEl = byId('inspector-backdrop');
  if (backdropEl) backdropEl.classList.toggle('is-open', isMobile && inspectorOpen);
  if (isMobile) {
    sidebar.classList.remove('translate-x-0', 'translate-x-full');
    sidebar.classList.toggle('mobile-inspector-collapsed', !inspectorOpen);
  } else {
    sidebar.classList.remove('mobile-inspector-collapsed');
    sidebar.classList.toggle('translate-x-0', inspectorOpen);
    sidebar.classList.toggle('translate-x-full', !inspectorOpen);
  }
  if (leafletMap) {
    setTimeout(redrawDashboardRoadsAfterLayoutChange, 240);
  }
}

// Some GPUs/browsers drop the road layer from the screen after the sidebar slides over or
// away from the map. Re-measure the map and re-draw the road lines once the slide has finished.
function redrawDashboardRoadsAfterLayoutChange() {
  if (!leafletMap || appMode !== 'dashboard') return;
  try {
    leafletMap.invalidateSize({ pan: false });
    renderPolylinesOnMap(byId('timing-filter-select')?.value || 'all');
  } catch (_) {}
}

(function bindSidebarTransitionRedraw() {
  const sidebar = byId('inspector-sidebar');
  if (!sidebar) return;
  sidebar.addEventListener('transitionend', e => {
    if (e.target === sidebar && e.propertyName === 'transform') redrawDashboardRoadsAfterLayoutChange();
  });
})();

function renderEmptyInspector() {
  const titleEl = byId('inspector-title');
  const contentEl = byId('inspector-content');
  if (isInitialDataLoading) {
    if (titleEl) titleEl.textContent = 'Loading roads…';
    if (contentEl) {
      contentEl.innerHTML = `
        <div class="space-y-4" role="status" aria-live="polite">
          <div class="flex items-center gap-2.5 py-1">
            <span class="sw-spinner"></span>
            <span class="text-sm font-bold text-audit-ink">Loading road data…</span>
          </div>
          <div class="space-y-2.5">
            <div class="sw-skeleton h-4 w-2/3"></div>
            <div class="sw-skeleton h-8 w-full"></div>
            <div class="sw-skeleton h-2.5 w-full"></div>
          </div>
          <div class="grid grid-cols-4 gap-2">
            <div class="sw-skeleton h-12"></div><div class="sw-skeleton h-12"></div><div class="sw-skeleton h-12"></div><div class="sw-skeleton h-12"></div>
          </div>
          <div class="space-y-2">
            <div class="sw-skeleton h-6 w-full"></div><div class="sw-skeleton h-6 w-full"></div><div class="sw-skeleton h-6 w-5/6"></div>
          </div>
        </div>`;
    }
    return;
  }
  if (titleEl) {
    titleEl.textContent = allSegments.length === 0 ? 'No Road Data' : 'No Matching Road Segments';
  }
  if (contentEl) {
    contentEl.innerHTML = allSegments.length === 0
      ? `
        <div class="py-2 space-y-3">
          <div class="text-sm font-extrabold text-audit-ink">No road audits recorded yet</div>
          <p class="text-xs text-audit-slate leading-relaxed">
            No live road segments are available right now. Switch to <strong>Submit rating</strong> or sync with Supabase to view recorded segments.
          </p>
          <div class="space-y-2 pt-1">
            <button type="button" onclick="switchAppMode('audit')"
              class="cursor-pointer inline-flex items-center justify-center w-full py-2 px-3.5 rounded-xl bg-audit-accent hover:bg-audit-accentHover text-audit-ink text-xs font-extrabold transition">
              Switch to Submit rating
            </button>
            <button type="button" onclick="refreshFromCloud(true)"
              class="cursor-pointer inline-flex items-center justify-center w-full py-2 px-3 rounded-xl bg-audit-ink hover:bg-gray-800 text-white text-xs font-bold transition">
              Sync Database
            </button>
          </div>
        </div>
      `
      : `
        <div class="py-6 text-center space-y-2">
          <div class="text-sm font-bold text-audit-ink">No road segments match the current filter</div>
          <p class="text-xs text-audit-muted">Try adjusting the timing slot or score filter above.</p>
        </div>
      `;
  }
}

function renderInspectorForSegment(segId, slotFilter) {
  // A selected junction takes the sidebar until a road is picked again
  if (selectedJunctionId !== null && typeof allJunctions !== 'undefined' && allJunctions.some(x => x.junctionId === selectedJunctionId)) {
    renderInspectorForJunction(selectedJunctionId);
    return;
  }
  const seg = (allSegments || []).find(s => s.id === segId);
  const kickEl = byId('inspector-kicker'); if (kickEl) kickEl.textContent = 'Road Segment Inspector';
  const titleEl = byId('inspector-title');
  const contentEl = byId('inspector-content');
  if (!seg || !contentEl) return;

  if (titleEl) titleEl.textContent = seg.roadName;
  setEnglishSubtitle(seg.roadName);

  const activeScore = getActiveScoreForSegment(seg, slotFilter);
  const barColor = scoreToColorHex(activeScore);
  const canDelete = isAuthorizedUser();
  const safePathCoords = Array.isArray(seg.pathCoords) ? seg.pathCoords : [];

  const seasonRecs = (seg.submissions || []).filter(r => isRatingCurrent(r) && hasRecordedScore(r.score));
  const seasonGridHtml = SEASONS.map(se => {
    const vals = seasonRecs.filter(r => seasonOf(r.auditDate) === se.id).map(r => r.score);
    const med = vals.length ? computeMedian(vals) : null;
    return `
      <div class="rounded-xl border border-audit-line/80 bg-white/80 p-2.5">
        <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">${se.label}</div>
        <div class="text-sm font-extrabold tabular-nums mt-0.5" style="color:${med !== null ? scoreToColorHex(med) : '#94A3B8'}">${med !== null ? med.toFixed(1) : '—'}</div>
        <div class="text-[10px] text-audit-muted tabular-nums">${vals.length} rating${vals.length === 1 ? '' : 's'}</div>
      </div>`;
  }).join('');
  const slotGridHtml = TIMING_SLOTS.map(slot => {
    const sMed = seg.slotMedians?.[slot.id];
    const hasVal = sMed !== null && sMed !== undefined;
    const sColor = hasVal ? scoreToColorHex(sMed) : '#94A3B8';
    return `
      <div class="rounded-xl border border-audit-line/80 bg-white/80 p-2.5">
        <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">${escapeHtml(slot.label)}</div>
        <div class="text-sm font-extrabold tabular-nums mt-0.5" style="color:${sColor}">
          ${hasVal ? sMed.toFixed(1) : '—'}
        </div>
      </div>
    `;
  }).join('');

  const paramRowsHtml = PARAMETERS.map(p => {
    const pMed = seg.paramMedians?.[p.id];
    const hasVal = pMed !== null && pMed !== undefined;
    const pColor = hasVal ? scoreToColorHex(pMed) : '#94A3B8';
    const weightTooltip = `Weight: ${p.weight}%`;

    return `
      <div class="py-2 flex items-center justify-between gap-3">
        <div class="min-w-0 flex items-baseline gap-1.5">
          <span class="text-xs font-semibold text-audit-ink truncate">${escapeHtml(p.name)}</span>
          <span title="${escapeAttr(weightTooltip)}" aria-label="${escapeAttr(weightTooltip)}" class="text-[11px] text-audit-muted tabular-nums shrink-0 cursor-help">${p.weight}%</span>
        </div>
        <span class="text-xs font-extrabold tabular-nums shrink-0" style="color:${pColor}">
          ${hasVal ? `${pMed.toFixed(1)} / 100` : '—'}
        </span>
      </div>
    `;
  }).join('');

  const filteredSubs = slotFilter && slotFilter !== 'all'
    ? (seg.submissions || []).filter(s => s.slotId === slotFilter)
    : (seg.submissions || []);
  const subsToShow = filteredSubs.length > 0 ? filteredSubs : (seg.submissions || []);

  const submissionCardsHtml = subsToShow.map(sub => {
    const rScore = sub.score !== null && sub.score !== undefined ? Number(sub.score) : null;
    const rColor = scoreToColorHex(rScore);
    return `
      <div class="flex items-center justify-between gap-2 rounded-xl border border-audit-line/80 bg-white/80 px-3 py-2 text-xs">
        <div>
          <div class="font-bold text-audit-ink">${escapeHtml(sub.reviewerName)}</div>
          <div class="text-[10px] uppercase font-semibold text-audit-muted">${escapeHtml(sub.slotId)}</div>
        </div>
        <div class="flex items-center gap-1">
          <div class="font-extrabold text-sm tabular-nums" style="color:${rColor}">
            ${rScore !== null ? `${rScore.toFixed(1)}` : '—'}
          </div>
          ${flagButtonHtml(sub.submissionId, 'icon')}
        </div>
      </div>
    `;
  }).join('');

  contentEl.innerHTML = `
    <div class="pb-3 border-b border-audit-line/70 space-y-2.5">
      <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted tabular-nums">
        ${escapeHtml(seg.locality)} · Road #${escapeHtml(seg.roadId)}
      </div>

      <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
        ${zoningBadgeHtml(normalizeZoningValue(seg.zoning))}
        <span class="px-2 py-0.5 rounded-md bg-white/90 border border-audit-line font-bold text-audit-ink">
          ${escapeHtml(seg.density)}
        </span>
        ${seg.roadSize ? `<span class="px-2 py-0.5 rounded-md bg-white/90 border border-audit-line font-bold text-audit-ink">${escapeHtml(roadSizeShort(seg.roadSize))}</span>` : ''}
        <span class="text-audit-slate">${hintIcon('Zoning is the main land use along the road. Density is how many people walk there: busier streets need wider footpaths to score well. Road size is the number of vehicle lanes, or pedestrian-only.')}</span>
      </div>

      ${scoreRowHtml(slotFilter && slotFilter !== 'all' ? `${slotFilter.toUpperCase()} median score` : 'Median walkability score', activeScore, 'lg', hintIcon("The middle score of all ratings for this road, so one unusually high or low rating can't pull it much."))}
      ${freshnessNoteHtml(seg)}
      ${bySideHtml(seg)}
      ${byPartHtml(seg, slotFilter)}

      <div class="grid grid-cols-2 gap-2 pt-1 text-[11px] text-audit-slate tabular-nums">
        <div><span class="text-audit-muted">Road ID:</span> <strong>#${escapeHtml(seg.roadId)}</strong></div>
        <div><span class="text-audit-muted">Audited Route Length:</span> <strong>${seg.lengthMeters ? `${seg.lengthMeters} m` : '—'}</strong></div>
        <div class="col-span-2"><span class="text-audit-muted">Last rated:</span> <strong>${seg.lastRatedDate ? escapeHtml(formatReportDate(seg.lastRatedDate)) : '—'}</strong>${seg.currentCount !== seg.submissionCount ? ` <span class="text-audit-muted">· ${seg.submissionCount - seg.currentCount} older than 2 years, not counted</span>` : ''}</div>
        <div><span class="text-audit-muted">Waypoints:</span> <strong>${safePathCoords.length}</strong></div>
        <div><span class="text-audit-muted">Submissions:</span> <strong>${seg.submissionCount}</strong></div>
      </div>


      <div class="flex items-center gap-2 pt-1">
        <button type="button" onclick="addRatingForRoadFromInspector('${escapeAttr(seg.id)}')"
          class="flex-1 py-2 px-3 rounded-xl bg-audit-accent hover:bg-audit-accentHover text-audit-ink text-xs font-extrabold transition">
          Rate this road
        </button>
        ${canDelete ? `
          <button type="button" onclick="deleteRoadGroupFromDashboard('${escapeAttr(seg.id)}')"
            class="py-2 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold transition">
            Delete
          </button>
        ` : ''}
      </div>
    </div>

    <div class="space-y-2">
      <h4 class="inspector-section-heading text-xs font-extrabold uppercase tracking-wider">Scores by parameter${hintIcon("The median rating for each parameter across this road's ratings. The % is how much that parameter counts towards the overall score.")}</h4>
      <div class="rounded-xl border border-audit-line/80 bg-white/80 px-3.5 py-1 divide-y divide-audit-line/70">${paramRowsHtml}</div>
    </div>

    <div class="space-y-2">
      <h4 class="inspector-section-heading text-xs font-extrabold uppercase tracking-wider">Walkability by time of day${hintIcon('The median score of ratings made in each part of the day. A dash means nobody has rated this road at that time yet.')}</h4>
      <div class="grid grid-cols-4 gap-2">${slotGridHtml}</div>
    </div>

    <div class="space-y-2">
      <h4 class="inspector-section-heading text-xs font-extrabold uppercase tracking-wider">Walkability by season${hintIcon('The median score of ratings walked in each season. Monsoon is 1 June to 15 October, winter 16 October to 15 March, summer 16 March to 31 May. A dash means nobody has rated this road in that season yet.')}</h4>
      <div class="grid grid-cols-3 gap-2">${seasonGridHtml}</div>
      ${(() => { const ms = monsoonForSegment(seg); return ms ? monsoonStripHtml(ms, 'Monsoon conditions') : ''; })()}
    </div>

    <div class="space-y-2">
      <h4 class="inspector-section-heading text-xs font-extrabold uppercase tracking-wider">Recorded Submissions (${subsToShow.length})</h4>
      <div class="space-y-1.5">${submissionCardsHtml}</div>
    </div>
  `;
}

async function deleteRoadGroupFromDashboard(segId) {
  const session = await verifyAdminSession('delete road entries');
  if (!session) return;

  const seg = (allSegments || []).find(s => s.id === segId);
  if (!seg) return;

  const confirmed = await requestUserConfirmation(
    'Delete Road Segment',
    `Delete all ${seg.submissionCount} submission(s) for "${seg.roadName}" (Road #${seg.roadId})?`
  );
  if (!confirmed) return;

  const savedList = loadSavedSubmissions();
  const matchingItems = savedList.filter(item => Number(item.submission?.roadId) === Number(seg.roadId));

  for (const item of matchingItems) {
    if (item.submission?.submissionId) {
      const res = await deleteSubmissionFromSupabase(item.submission.submissionId);
      if (!res.ok && isSupabaseReady()) {
        showToast(res.detail || 'Could not delete from Supabase. Check account permissions.', 'warn');
        return;
      }
    }
  }

  const remainingSaved = savedList.filter(item => Number(item.submission?.roadId) !== Number(seg.roadId));
  writeSavedSubmissions(remainingSaved);

  allSegments = rebuildSegmentsFromSubmissions(remainingSaved);
  if (selectedSegmentId === seg.id) {
    selectedSegmentId = allSegments.length > 0 ? allSegments[0].id : null;
  }
  persistSegmentsToStorage(allSegments);
  applyFiltersAndRender();
  if (currentView === 'analytics') renderAnalyticsView(); else if (currentView === 'leaderboard') renderLeaderboardView();
  showToast(`Deleted "${seg.roadName}".`, 'success');
}

let toastTimer = null;
function showToast(msg, type = 'info') {
  const toast = byId('dashboard-toast');
  const msgEl = byId('dashboard-toast-msg');
  if (!toast || !msgEl) {
    console.warn('[Toast Fallback]', msg);
    return;
  }
  if (toastTimer) clearTimeout(toastTimer);
  msgEl.textContent = String(msg ?? '');
  toast.className = 'pointer-events-auto rounded-xl px-3.5 py-2.5 text-xs font-semibold shadow-lg border flex items-center justify-between gap-2 backdrop-blur-md ';
  if (type === 'success') toast.className += 'bg-emerald-50/95 text-emerald-950 border-emerald-300';
  else if (type === 'warn') toast.className += 'bg-rose-50/95 text-rose-950 border-rose-300';
  else toast.className += 'bg-audit-accentSoft/95 text-audit-ink border-audit-accent';
  toast.classList.remove('hidden');
  toastTimer = setTimeout(() => hideToast(), 4500);
}

function hideToast() {
  const toast = byId('dashboard-toast');
  if (toast) toast.classList.add('hidden');
}

// =======================================================================
// 11. AUDIT MODE: NEW ROAD SUBMISSION + EXISTING ROAD VIEW / EDIT LOCK
// =======================================================================

let bannerTimeoutId = null;

function showBanner(message, type = 'info', autoHideMs = 0) {
  const banner = byId('status-banner');
  const box = byId('status-banner-box');
  const textEl = byId('status-banner-text');
  if (!banner || !box || !textEl) {
    showToast(message, type);
    return;
  }
  if (bannerTimeoutId) { clearTimeout(bannerTimeoutId); bannerTimeoutId = null; }
  textEl.textContent = String(message ?? '');
  box.className = 'rounded-xl px-4 py-3 border flex items-center justify-between gap-3 text-xs sm:text-sm font-medium shadow-xs ';
  if (type === 'success') box.className += 'bg-emerald-50 text-emerald-950 border-emerald-200';
  else if (type === 'warn') box.className += 'bg-rose-50 text-rose-950 border-rose-200';
  else box.className += 'bg-audit-accentSoft text-audit-ink border-audit-accent';
  banner.classList.remove('hidden');
  if (autoHideMs > 0) {
    bannerTimeoutId = setTimeout(() => { hideBanner(); bannerTimeoutId = null; }, autoHideMs);
  }
}

function hideBanner() {
  if (bannerTimeoutId) { clearTimeout(bannerTimeoutId); bannerTimeoutId = null; }
  const banner = byId('status-banner');
  if (banner) banner.classList.add('hidden');
}

// =======================================================================
// REPORT CARD (PDF) — built in the browser; jsPDF is loaded only when first needed
// =======================================================================

const JSPDF_CDN_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
let jsPdfLoadPromise = null;

function loadJsPdf() {
  if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
  if (jsPdfLoadPromise) return jsPdfLoadPromise;
  jsPdfLoadPromise = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = JSPDF_CDN_URL;
    el.async = true;
    el.onload = () => {
      if (window.jspdf && window.jspdf.jsPDF) resolve(window.jspdf.jsPDF);
      else reject(new Error('PDF library loaded but is unavailable.'));
    };
    el.onerror = () => {
      jsPdfLoadPromise = null;
      reject(new Error('Could not load the PDF library. Check your internet connection and try again.'));
    };
    document.head.appendChild(el);
  });
  return jsPdfLoadPromise;
}

// Standard PDF fonts only cover Latin-1, so map/strip anything else.
function pdfSafeText(value) {
  return String(value ?? '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/→/g, '->')
    .replace(/×/g, 'x')
    .replace(/[ \t]+/g, ' ')
    .replace(/[^\n\x20-\x7E -ÿ]/g, '?')
    .trim();
}

function hexToRgbArray(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return [100, 116, 139];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function formatReportDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return String(iso || '-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1] || m[2]} ${m[1]}`;
}

function getScoreBandLabel(score) {
  if (!hasRecordedScore(score)) return 'Not scored';
  const n = Number(score);
  if (n >= 70) return 'Good';
  if (n >= 40) return 'Moderate';
  return 'Poor';
}

// ---- static route map (basemap tiles + route) drawn on a canvas ----
function loadReportTile(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => reject(new Error('tile timeout')), 9000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); reject(new Error('tile failed')); };
    img.src = url;
  });
}

function reportMercator(lat, lng, zoom) {
  const scale = 256 * Math.pow(2, zoom);
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale
  };
}

async function renderReportMapImage(pathCoords, routeColor, width = 1000, height = 360, opts = {}) {
  const pts = (Array.isArray(pathCoords) ? pathCoords : []).filter(p => Number.isFinite(Number(p?.lat)) && Number.isFinite(Number(p?.lng)));
  if (pts.length === 0) return null;
  const pad = 70;
  const fitPts = Array.isArray(opts.fitPts) && opts.fitPts.length ? opts.fitPts : pts;

  let zoom = 8;
  for (let z = REPORT_MAX_ZOOM; z >= 8; z--) {
    const px = fitPts.map(p => reportMercator(Number(p.lat), Number(p.lng), z));
    const spanX = Math.max(...px.map(p => p.x)) - Math.min(...px.map(p => p.x));
    const spanY = Math.max(...px.map(p => p.y)) - Math.min(...px.map(p => p.y));
    if (spanX <= width - 2 * pad && spanY <= height - 2 * pad) { zoom = z; break; }
  }

  const px = pts.map(p => reportMercator(Number(p.lat), Number(p.lng), zoom));
  const fitPx = fitPts.map(p => reportMercator(Number(p.lat), Number(p.lng), zoom));
  const cx = (Math.min(...fitPx.map(p => p.x)) + Math.max(...fitPx.map(p => p.x))) / 2;
  const cy = (Math.min(...fitPx.map(p => p.y)) + Math.max(...fitPx.map(p => p.y))) / 2;
  const originX = cx - width / 2;
  const originY = cy - height / 2;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#E5E7EB';
  ctx.fillRect(0, 0, width, height);

  // basemap tiles (the same OpenStreetMap street map as the site)
  const n = Math.pow(2, zoom);
  const tileJobs = [];
  for (let tx = Math.floor(originX / 256); tx <= Math.floor((originX + width) / 256); tx++) {
    for (let ty = Math.floor(originY / 256); ty <= Math.floor((originY + height) / 256); ty++) {
      if (ty < 0 || ty >= n) continue;
      const wrappedX = ((tx % n) + n) % n;
      const url = TILE_CONFIGS.street.url.replace('{z}', zoom).replace('{x}', wrappedX).replace('{y}', ty);
      tileJobs.push(
        loadReportTile(url).then(img => ({ img, dx: tx * 256 - originX, dy: ty * 256 - originY }))
      );
    }
  }
  const settled = await Promise.allSettled(tileJobs);
  let tilesDrawn = 0;
  settled.forEach(r => {
    if (r.status === 'fulfilled') {
      try { ctx.drawImage(r.value.img, r.value.dx, r.value.dy, 256, 256); tilesDrawn++; } catch (_) {}
    }
  });
  if (tilesDrawn === 0) {
    ctx.strokeStyle = '#D1D5DB';
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= width; gx += 50) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, height); ctx.stroke(); }
    for (let gy = 0; gy <= height; gy += 50) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(width, gy); ctx.stroke(); }
  }

  // route
  const screen = px.map(p => ({ x: p.x - originX, y: p.y - originY }));
  const drawLine = (color, lw) => {
    ctx.beginPath();
    screen.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  };
  if (opts.junction) {
    // concentric circles, like the junction icon on the map
    const p = screen[0];
    ctx.beginPath(); ctx.arc(p.x, p.y, 26, 0, Math.PI * 2); ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.lineWidth = 9; ctx.strokeStyle = routeColor || '#14181F'; ctx.stroke();
    ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, Math.PI * 2); ctx.fillStyle = routeColor || '#14181F'; ctx.fill();
  } else {
  drawLine('#FFFFFF', 11);
  drawLine(routeColor || '#14181F', 6);
  }

  const dot = (p, fill) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
  };
  if (!opts.junction) {
    dot(screen[0], '#16A34A');
    if (screen.length > 1) dot(screen[screen.length - 1], '#DC2626');
  }

  // scale bar
  const midLat = pts.reduce((a, p) => a + Number(p.lat), 0) / pts.length;
  const metersPerPx = (156543.03392 * Math.cos((midLat * Math.PI) / 180)) / Math.pow(2, zoom);
  const niceLens = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
  const barLen = niceLens.find(l => l / metersPerPx >= 70) || niceLens[niceLens.length - 1];
  const barPx = barLen / metersPerPx;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillRect(14, height - 44, barPx + 24, 30);
  ctx.fillStyle = '#14181F';
  ctx.fillRect(26, height - 24, barPx, 4);
  ctx.fillRect(26, height - 30, 2, 10);
  ctx.fillRect(26 + barPx - 2, height - 30, 2, 10);
  ctx.font = 'bold 13px Arial, Helvetica, sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(barLen >= 1000 ? `${barLen / 1000} km` : `${barLen} m`, 26, height - 33);

  // attribution
  const attribution = tilesDrawn > 0 ? '(c) OpenStreetMap contributors' : 'Basemap unavailable - route only';
  ctx.font = '12px Arial, Helvetica, sans-serif';
  const tw = ctx.measureText(attribution).width;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillRect(width - tw - 22, height - 26, tw + 16, 20);
  ctx.fillStyle = '#374151';
  ctx.fillText(attribution, width - tw - 14, height - 11);

  // rounded corners (the map sits on a white card)
  const cr = 22;
  ctx.fillStyle = '#FFFFFF';
  [[0, 0, 1, 1], [width, 0, -1, 1], [0, height, 1, -1], [width, height, -1, -1]].forEach(([x0, y0, sx, sy]) => {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + sx * cr, y0);
    ctx.quadraticCurveTo(x0, y0, x0, y0 + sy * cr);
    ctx.closePath();
    ctx.fill();
  });

  let dataUrl = null;
  try {
    dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  } catch (_) {
    dataUrl = null;
  }
  return dataUrl ? { dataUrl, width, height, tilesDrawn } : null;
}

// ---- site logo (yellow tile + map icon, same path as the page header) rendered for the PDF ----
function renderReportLogoPng() {
  try {
    const size = 240;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const x = c.getContext('2d');
    x.fillStyle = '#FFFFFF';
    x.fillRect(0, 0, size, size);
    const r = 58;
    x.fillStyle = '#FDC700';
    x.beginPath();
    x.moveTo(r, 0);
    x.arcTo(size, 0, size, size, r);
    x.arcTo(size, size, 0, size, r);
    x.arcTo(0, size, 0, 0, r);
    x.arcTo(0, 0, size, 0, r);
    x.closePath();
    x.fill();
    const k = (size * 0.5) / 24;
    x.save();
    x.translate((size - 24 * k) / 2, (size - 24 * k) / 2);
    x.scale(k, k);
    x.strokeStyle = '#14181F';
    x.lineWidth = 2.2;
    x.lineCap = 'round';
    x.lineJoin = 'round';
    if (typeof Path2D === 'function') {
      x.stroke(new Path2D('M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7'));
    } else {
      x.beginPath();
      x.moveTo(3, 5.6); x.lineTo(9, 7); x.lineTo(15, 4); x.lineTo(21, 7.6); x.lineTo(21, 18.4); x.lineTo(15, 17); x.lineTo(9, 20); x.lineTo(3, 16.4); x.closePath();
      x.moveTo(9, 7); x.lineTo(9, 20); x.moveTo(15, 4); x.lineTo(15, 17);
      x.stroke();
    }
    x.restore();
    return c.toDataURL('image/png');
  } catch (_) {
    return null;
  }
}

// ---- PDF: white, print-safe layout (no full-bleed fills; content stays inside printer margins) ----
async function buildReportCardPdf(submissionId) {
  const JsPdf = await loadJsPdf();
  const idStr = String(submissionId || '').trim();
  const found = loadSavedSubmissions().find(item => item.submission?.submissionId === idStr);
  if (!found) throw new Error('This submission could not be found.');
  const sub = normalizeSubmission(found.submission);

  const seg = (allSegments || []).find(s => Number(s.roadId) === Number(sub.roadId)) || null;
  const score = computeSubmissionWeightedScore(sub);
  const hasScore = hasRecordedScore(score);
  const scoreRgb = hexToRgbArray(scoreToColorHex(score));
  const density = normalizeDensityValue(sub.density);
  const zoning = normalizeZoningValue(sub.zoning);
  const pts = normalizePathCoords(sub.pathCoords, sub.startCoord, sub.stopCoord);
  const lengthM = computePathLengthMeters(pts);
  const lengthLabel = lengthM === null ? '-' : (lengthM >= 1000 ? `${(lengthM / 1000).toFixed(2)} km` : `${lengthM} m`);
  const slotLabel = TIMING_SLOTS.find(s => s.id === sub.timingSlot)?.label || sub.timingSlot || '-';
  const reviewer = getEffectiveReviewerName(sub.reviewerName);
  const medianVal = seg && hasRecordedScore(seg.overallMedian) ? Number(seg.overallMedian) : null;

  const mapImg = await renderReportMapImage(pts, scoreToColorHex(score), 1000, 470);
  const siblings = (seg?.submissions || []).slice().sort((x, z) => String(z.auditDate || '').localeCompare(String(x.auditDate || '')));
  const seasonLabel = (SEASONS.find(se => se.id === seasonOf(sub.auditDate)) || {}).label || '-';
  const ends = [sub.startName, sub.stopName].every(Boolean) ? `A: ${sub.startName}  to  B: ${sub.stopName}` : (pts.length > 1 ? `A ${Number(pts[0].lat).toFixed(5)}, ${Number(pts[0].lng).toFixed(5)}  to  B ${Number(pts[pts.length - 1].lat).toFixed(5)}, ${Number(pts[pts.length - 1].lng).toFixed(5)}` : '');
  const R = {
    docTitle: `Walkability Report Card - ${pdfSafeText(sub.roadName)}`,
    subject: String(sub.submissionId),
    kicker: 'Walkability Report Card',
    name: sub.roadName || 'Untitled road',
    subline: `Audited ${formatReportDate(sub.auditDate)}  ·  ${slotLabel}  ·  Reviewer: ${reviewer}`,
    chips: [sub.locality || 'Mumbai', zoning, density, sub.roadSize ? roadSizeShort(sub.roadSize) : '', sideDescription(sub) || ''],
    score, bandWord: 'walkability',
    mapImg, mapTitle: `Audited route  ·  ${lengthLabel}`, mapCaption: ends,
    details: [['Road', `#${sub.roadId ?? '-'}`], ['Zoning', zoning], ['Density', density], ['Road size', sub.roadSize ? roadSizeShort(sub.roadSize) : '-'], ['Side', sideDescription(sub) || 'Both sides'], ['Season', seasonLabel]],
    median: { label: 'Road median', value: medianVal, sub: `${seg ? seg.submissionCount : 1} rating(s) on this road, by time of day:` },
    slots: TIMING_SLOTS.map(sl => ({ label: sl.label, value: seg?.slotMedians?.[sl.id], current: sl.id === sub.timingSlot })),
    paramsTitle: 'Parameter breakdown',
    params: PARAMETERS.map(p => {
      const val = sub.scores?.[p.id];
      const ok = hasRecordedScore(val);
      return { name: p.name, weight: p.weight, score: ok ? Number(val) : null,
        level: ok ? String(getParamLevelLabel(p, val, density, sub.safetyDetail, sub) || '').replace(/^\d+(\.\d+)?\s*·\s*/, '') : 'Not rated',
        note: String(sub.notes?.[p.id] || '').trim(), right: ok ? `+${((Number(val) * p.weight) / 100).toFixed(1)} pts` : 'not rated' };
    }),
    monsoon: monsoonApplies(sub.auditDate) ? monsoonReportLine(sub.monsoon) : null,
    others: siblings.length > 1 ? { title: `All ratings of this road (${siblings.length})`, rows: siblings.map(r => ({ id: r.submissionId, date: formatReportDate(r.auditDate), slot: TIMING_SLOTS.find(sl => sl.id === r.slotId)?.label || r.slotId || '-', reviewer: getEffectiveReviewerName(r.reviewerName), score: r.score, current: r.submissionId === sub.submissionId })) } : null,
    method: `Scores come from ${PARAMETERS.length} parameters whose weights total 100%. A road's score on the map is the median of its ratings from the last two years, so one unusual rating does not distort it. Bands: Good 70-100, Moderate 40-69.9, Poor below 40.`,
    fileName: `Walkability-Report-Card_${(pdfSafeText(sub.roadName || 'road').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'road')}_${String(sub.submissionId).replace(/[^A-Za-z0-9_-]+/g, '')}.pdf`
  };
  return renderOnePageReport(JsPdf, R, renderReportLogoPng());
}

// ---- One-page report card (streets and junctions share this layout) ----
// R: { docTitle, subject, kicker, name, subline, chips:[], score, bandWord, mapImg, mapTitle, mapCaption,
//      details:[[label, value]], median:{label, value, sub}, slots:[{label, value, current}], paramsTitle,
//      params:[{name, weight, score, level, note, right}], monsoon:{score, text}|null, totalLabel,
//      others:{title, rows:[{id, date, slot, reviewer, score, current}]}|null, method, fileName }
function monsoonReportLine(m) {
  const mm = normalizeMonsoon(m);
  if (!hasMonsoonAnswers(mm)) return null;
  const parts = [];
  const lbl = (list, v) => (list.find(o => o.id === v) || {}).label;
  if (mm.water) parts.push(lbl(MONSOON_WATER, mm.water));
  if (mm.where && mm.where.length) parts.push('water on ' + mm.where.map(w => (lbl(MONSOON_WHERE, w) || '').replace(/^On the /i, '').toLowerCase()).join(', '));
  if (mm.slippery) parts.push(lbl(MONSOON_SLIPPERY, mm.slippery));
  if (mm.shelter) parts.push(lbl(MONSOON_SHELTER, mm.shelter));
  if (mm.hazards && mm.hazards.length) parts.push(mm.hazards.map(h => lbl(MONSOON_HAZARDS, h)).join(', '));
  return { score: computeMonsoonScore(mm), text: parts.filter(Boolean).join('  ·  ') };
}


// ---- Report cards in Marathi and Hindi ----
// Translate the card's text through the site's dictionaries; names people typed stay as written.
function translateReport(R) {
  const t = s => (s === null || s === undefined || s === '') ? s : window.sowI18n.t(String(s));
  // Answers built from parts ("Zebra crossings: None | Where people walk: Small detour") are translated piece by piece
  // A comma list of answers: translate the longest run of pieces that is a known phrase
  // (some phrases have commas of their own, e.g. "(no potholes, gaps or lips)")
  const tList = x => {
    const parts = x.split(', '), out = [];
    for (let i = 0; i < parts.length;) {
      let took = 1, best = t(parts[i]);
      for (let j = parts.length; j > i + 1; j--) { const seg = parts.slice(i, j).join(', '), tr = t(seg); if (tr !== seg && !/[A-Za-z]/.test(tr)) { best = tr; took = j - i; break; } }
      out.push(best); i += took;
    }
    return out.join(', ');
  };
  const latinN = v => (String(v).match(/[A-Za-z]/g) || []).length;
  const tScored = x => { const w = t(x); if (w !== x && !(x.includes(', ') && latinN(tList(x)) < latinN(w))) return w; if (w !== x) return tList(x); const m = /^(.*\S) \((\d+(?:\.\d+)?)\)$/.exec(x); if (m) return `${t(m[1])} (${m[2]})`; return x.includes(', ') ? tList(x) : x; };   // "Well lit (100)", "Vendors or stalls, Bollards"
  const tParts = s => (s === null || s === undefined || s === '') ? s : String(s).split(' | ').map(seg => seg.split(' · ').map(x => {
    const whole = tScored(x);
    const i = x.indexOf(': ');
    if (i <= 0) return whole;
    const split = `${t(x.slice(0, i))}: ${tScored(x.slice(i + 2))}`;
    const latin = v => (String(v).match(/[A-Za-z]/g) || []).length;   // keep whichever leaves less English
    return latin(split) < latin(whole) ? split : whole;
  }).join(' · ')).join(' | ');
  return {
    ...R,
    docTitle: R.docTitle, kicker: t(R.kicker), subline: t(R.subline),
    chips: (R.chips || []).map(tParts), mapTitle: t(R.mapTitle),
    details: R.details.map(([k, v]) => [t(k), tParts(v)]),
    median: { ...R.median, label: t(R.median.label), sub: t(R.median.sub) },
    slots: (R.slots || []).map(sl => ({ ...sl, label: t(sl.label) })),
    paramsTitle: t(R.paramsTitle),
    params: R.params.map(p => ({ ...p, name: t(p.name), level: tParts(p.level || 'Not rated'), right: t(p.right) })),
    monsoon: R.monsoon ? { ...R.monsoon, text: R.monsoon.text.split('  ·  ').map(t).join('  ·  ') } : null,
    others: R.others ? { ...R.others, title: t(R.others.title), rows: R.others.rows.map(r => ({ ...r, slot: t(r.slot), date: t(r.date) })) } : null,
    method: t(R.method),
    problems: R.problems ? tParts(R.problems) : ''
  };
}

function loadImageEl(src) {
  return new Promise(resolve => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => resolve(null); im.src = src; });
}
async function loadReportFonts() {
  if (!document.fonts || !document.fonts.load) return;
  try {
    await Promise.all(['400', '700', 'italic 400'].flatMap(w => [
      document.fonts.load(`${w} 20px "Noto Sans Devanagari"`, 'नमस्ते'),
      document.fonts.load(`${w} 20px "Open Sans"`, 'Aa')
    ]));
  } catch (_) {}
}

// The small part of jsPDF's drawing API that the report card uses, drawn on a canvas in millimetres.
class CanvasReportDoc {
  constructor(images) {
    this.S = 8; // pixels per millimetre (about 200 dpi)
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(210 * this.S);
    this.canvas.height = Math.round(297 * this.S);
    this.ctx = this.canvas.getContext('2d');
    this.ctx.fillStyle = '#FFFFFF';
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.textBaseline = 'alphabetic';
    this.images = images || {};
    this.size = 10; this.style = 'normal'; this.lhf = 1.25; this.lw = 0.2;
    this.fill = '#000'; this.stroke = '#000'; this.textColor = '#000';
    this.internal = { pageSize: { getWidth: () => 210, getHeight: () => 297 } };
  }
  setProperties() {}
  setLineHeightFactor(f) { this.lhf = f; }
  setFont(_, style) { this.style = style || 'normal'; }
  setFontSize(pt) { this.size = pt; }
  setTextColor(r, g, b) { this.textColor = `rgb(${r},${g},${b})`; }
  setFillColor(r, g, b) { this.fill = `rgb(${r},${g},${b})`; }
  setDrawColor(r, g, b) { this.stroke = `rgb(${r},${g},${b})`; }
  setLineWidth(w) { this.lw = w; }
  setLineCap(c) { this.ctx.lineCap = c === 'round' ? 'round' : 'butt'; }
  _font() {
    const px = this.size * 0.3528 * this.S;
    const weight = /bold/.test(this.style) ? 700 : 400;
    const italic = /italic/.test(this.style) ? 'italic ' : '';
    this.ctx.font = `${italic}${weight} ${px}px "Open Sans", "Noto Sans Devanagari", Arial, sans-serif`;
  }
  getTextWidth(t) { this._font(); return this.ctx.measureText(String(t)).width / this.S; }
  splitTextToSize(text, w) {
    const out = [];
    String(text).split('\n').forEach(par => {
      let line = '';
      par.split(/\s+/).forEach(word => {
        const tryLine = line ? `${line} ${word}` : word;
        if (line && this.getTextWidth(tryLine) > w) { out.push(line); line = word; } else line = tryLine;
      });
      out.push(line);
    });
    return out;
  }
  text(txt, x, y, opts = {}) {
    const lines = Array.isArray(txt) ? txt : [txt];
    this._font();
    const ctx = this.ctx;
    ctx.fillStyle = this.textColor;
    const lh = this.size * 0.3528 * this.lhf;
    lines.forEach((ln, i) => {
      const str = String(ln);
      const w = ctx.measureText(str).width / this.S;
      let xx = x;
      if (opts.align === 'right') xx = x - w;
      else if (opts.align === 'center') xx = x - w / 2;
      ctx.fillText(str, xx * this.S, (y + i * lh) * this.S);
    });
  }
  _path(style) {
    const ctx = this.ctx;
    if (style === 'F' || style === 'FD' || style === 'DF') { ctx.fillStyle = this.fill; ctx.fill(); }
    if (!style || style === 'S' || style === 'FD' || style === 'DF') { ctx.strokeStyle = this.stroke; ctx.lineWidth = this.lw * this.S; ctx.stroke(); }
  }
  roundedRect(x, y, w, h, rx, ry, style) {
    const S = this.S, ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x * S, y * S, w * S, h * S, Math.min(rx, w / 2, h / 2) * S);
    this._path(style);
  }
  rect(x, y, w, h, style) { const S = this.S; this.ctx.beginPath(); this.ctx.rect(x * S, y * S, w * S, h * S); this._path(style); }
  circle(x, y, r, style) { const S = this.S; this.ctx.beginPath(); this.ctx.arc(x * S, y * S, r * S, 0, Math.PI * 2); this._path(style); }
  line(x1, y1, x2, y2) { const S = this.S; this.ctx.beginPath(); this.ctx.moveTo(x1 * S, y1 * S); this.ctx.lineTo(x2 * S, y2 * S); this.ctx.strokeStyle = this.stroke; this.ctx.lineWidth = this.lw * this.S; this.ctx.stroke(); }
  addImage(src, _type, x, y, w, h) { const im = this.images[src]; if (im) this.ctx.drawImage(im, x * this.S, y * this.S, w * this.S, h * this.S); }
}

async function renderOnePageReport(JsPdf, R, logoPng) {
  // Marathi and Hindi (and names typed in Devanagari) are drawn on a page-sized canvas, where the
  // browser shapes the script correctly; the page then goes into the PDF as one image.
  const lang = (window.sowI18n && window.sowI18n.lang) || 'en';
  if (lang !== 'en') R = translateReport(R);
  const needsCanvas = lang !== 'en' || /[^\x00-\u024F\u2010-\u2026\u2192\u00D7\u2212\u03A3]/.test(JSON.stringify(R));
  const L = s => (lang === 'en' || !window.sowI18n) ? s : window.sowI18n.t(s);
  const safe = needsCanvas ? (v => String(v ?? '').replace(/[ \t]+/g, ' ').trim()) : pdfSafeText;
  const images = {};
  if (needsCanvas) {
    await loadReportFonts();
    for (const src of [logoPng, R.mapImg && R.mapImg.dataUrl].filter(Boolean)) images[src] = await loadImageEl(src);
  }
  const doc = needsCanvas ? new CanvasReportDoc(images) : new JsPdf({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  try { doc.setProperties({ title: R.docTitle, subject: R.subject, author: 'Walking Project', creator: 'Mumbai State of Walking' }); doc.setLineHeightFactor(1.25); } catch (_) {}
  const PW = doc.internal.pageSize.getWidth(), PH = doc.internal.pageSize.getHeight();
  const M = 12, CW = PW - 2 * M, BOTTOM = PH - 13;
  const C = { ink: [20, 24, 31], text2: [55, 65, 81], muted: [90, 98, 110], line: [214, 219, 226], track: [229, 231, 235], soft: [247, 248, 250], accent: [253, 199, 0], accentSoft: [255, 248, 214], amber: [150, 108, 0], white: [255, 255, 255] };
  const font = (size, style, rgb) => { doc.setFont('helvetica', style || 'normal'); doc.setFontSize(size); doc.setTextColor(rgb[0], rgb[1], rgb[2]); };
  const T = (txt, x, yy, size, style, rgb, opts) => { font(size, style, rgb); doc.text(txt, x, yy, opts); };
  const width = (txt, size, style) => { doc.setFont('helvetica', style || 'normal'); doc.setFontSize(size); return doc.getTextWidth(txt); };
  const fit = (txt, w, size, style) => { let s = safe(txt); if (width(s, size, style) <= w) return s; while (s.length > 1 && width(s + '...', size, style) > w) s = s.slice(0, -1); return s.trimEnd() + '...'; };
  const wrap = (txt, w, size, style) => { doc.setFont('helvetica', style || 'normal'); doc.setFontSize(size); return doc.splitTextToSize(safe(txt), w); };
  const card = (x, yy, w, h) => { doc.setFillColor(...C.white); doc.setDrawColor(...C.line); doc.setLineWidth(0.3); doc.roundedRect(x, yy, w, h, 2.8, 2.8, 'FD'); doc.setLineWidth(0.2); };
  const bar = (x, yy, w, pct, rgb, h = 1.6) => { doc.setFillColor(...C.track); doc.roundedRect(x, yy, w, h, h / 2, h / 2, 'F'); if (pct > 0) { doc.setFillColor(...rgb); doc.roundedRect(x, yy, Math.max(h, w * Math.min(100, pct) / 100), h, h / 2, h / 2, 'F'); } };
  const col = v => hasRecordedScore(v) ? hexToRgbArray(scoreToColorHex(Number(v))) : C.muted;
  const has = v => hasRecordedScore(v);
  const label = (txt, x, yy) => T(txt, x, yy, 7, 'bold', C.muted, { charSpace: 0.35 });

  // How much fits: notes get up to 2 lines, then 1, then none; other ratings fill what is left.
  const PARAM_BASE = 10.2, NOTE_LH = 3.1;
  const noteW = CW - 19 - 33;
  const notesFor = maxLines => R.params.map(p => {
    if (!p.note) return [];
    const lines = wrap(`${L('Note')}: ${p.note}`, noteW, 7.5, 'italic');
    if (lines.length <= maxLines) return lines;
    const keep = lines.slice(0, maxLines);
    keep[maxLines - 1] = fit(keep[maxLines - 1] + ' ' + lines.slice(maxLines).join(' '), noteW, 7.5, 'italic');
    return keep;
  });
  // the map and details row grows when the details list is long, so nothing spills out of its card
  const DETAILS_H = Math.max(64, Math.ceil(5.6 + 4.6 + R.details.length * 4.1 + 0.8 + 4.2 + 3.6 + (R.slots || []).length * 3.7 + 2));
  const problemsLines = R.problems ? wrap(`${L('Problems seen')}: ${R.problems}`, CW - 8, 7.5, 'normal') : [];
  const fixedH = 17 + 34 + (DETAILS_H + 3) + 8 + R.params.length * PARAM_BASE + (R.monsoon ? 11 : 0) + (problemsLines.length ? problemsLines.length * 3.4 + 5 : 0) + 15 + 11;
  let noteLines = notesFor(2);
  const notesH = nl => nl.reduce((s, l) => s + (l.length ? l.length * NOTE_LH + 0.6 : 0), 0);
  const avail = BOTTOM - 12 - fixedH;
  let notesCut = false;
  if (notesH(noteLines) > avail) {
    // One line per note, for as many notes as there is room; the rest are on the website.
    const one = notesFor(1);
    let used = 0;
    noteLines = one.map(l => {
      if (!l.length) return l;
      if (used + NOTE_LH + 0.6 > avail - 4) { notesCut = true; return []; }
      used += NOTE_LH + 0.6;
      return l;
    });
    if (R.params.some((p, i) => p.note && wrap(`${L('Note')}: ${p.note}`, noteW, 7.5, 'italic').length > 1)) notesCut = true;
  }
  const leftover = avail - notesH(noteLines) - (notesCut ? 4 : 0);
  const otherRows = R.others && R.others.rows.length > 1 ? Math.max(0, Math.min(R.others.rows.length, Math.floor((leftover - 13) / 4.6))) : 0;

  let y = 12;
  // header
  { const S = 10;
    if (logoPng) doc.addImage(logoPng, 'PNG', M, y, S, S); else { doc.setFillColor(...C.accent); doc.roundedRect(M, y, S, S, 2.6, 2.6, 'F'); }
    T('MUMBAI', M + S + 3, y + 4.6, 12.5, 'bold', C.ink, { charSpace: 0.45 });
    T('STATE OF WALKING', M + S + 3, y + 8.9, 7.2, 'bold', C.amber, { charSpace: 0.6 });
    T(safe(R.kicker), PW - M, y + 4.4, 10, 'bold', C.ink, { align: 'right' });
    T(safe(`${R.subject}  ·  ${L('made')} ${new Date().toLocaleDateString(lang === 'en' ? 'en-IN' : `${lang}-IN-u-nu-latn`, { dateStyle: 'medium' })}`), PW - M, y + 8.9, 7.5, 'normal', C.muted, { align: 'right' });
    y += S + 3;
    doc.setDrawColor(...C.line); doc.setLineWidth(0.3); doc.line(M, y, PW - M, y);
    doc.setDrawColor(...C.accent); doc.setLineWidth(0.9); doc.line(M, y, M + 20, y); doc.setLineWidth(0.2);
    y += 4; }

  // hero: name and score
  { const H = 31; const ringX = PW - M - 15;
    const nameLines = wrap(R.name || '-', CW - 40, 16, 'bold').slice(0, 2);
    T(nameLines, M, y + 6, 16, 'bold', C.ink);
    let ty = y + 6 + nameLines.length * 6.4;
    T(fit(R.subline, CW - 40, 9, 'normal'), M, ty, 9, 'normal', C.text2);
    ty += 5.2;
    let cx = M;
    (R.chips || []).filter(Boolean).forEach(c => {
      const t = fit(c, 60, 7.5, 'bold'); const w = width(t, 7.5, 'bold') + 5;
      if (cx + w > M + CW - 40) return;
      doc.setFillColor(...C.soft); doc.setDrawColor(...C.line); doc.setLineWidth(0.25); doc.roundedRect(cx, ty - 3.6, w, 5, 2.5, 2.5, 'FD');
      T(t, cx + 2.5, ty, 7.5, 'bold', C.text2); cx += w + 2;
    });
    // score ring
    const sc = R.score, rgb = col(sc), r = 11, cy = y + 12.5;
    doc.setLineCap('round'); doc.setLineWidth(2.2); doc.setDrawColor(...C.track); doc.circle(ringX, cy, r, 'S');
    if (has(sc)) { doc.setDrawColor(...rgb); const pct = Math.min(100, Number(sc)); const steps = Math.max(3, Math.round(120 * pct / 100)); let prev = null;
      for (let i = 0; i <= steps; i++) { const a = -Math.PI / 2 + 2 * Math.PI * pct / 100 * (i / steps); const p = { x: ringX + r * Math.cos(a), y: cy + r * Math.sin(a) }; if (prev) doc.line(prev.x, prev.y, p.x, p.y); prev = p; } }
    doc.setLineWidth(0.2); doc.setLineCap('butt');
    T(has(sc) ? Number(sc).toFixed(1) : '-', ringX, cy + 1.6, 17, 'bold', has(sc) ? rgb : C.muted, { align: 'center' });
    T(L('out of 100'), ringX, cy + 5.6, 6.5, 'normal', C.muted, { align: 'center' });
    const band = L(getScoreBandLabel(sc)); const bw = width(band, 8, 'bold') + 6;
    doc.setFillColor(...(has(sc) ? rgb : C.muted)); doc.roundedRect(ringX - bw / 2, cy + r + 2.2, bw, 5, 2.5, 2.5, 'F');
    T(band, ringX, cy + r + 5.8, 8, 'bold', C.white, { align: 'center' });
    y += H + 3; }

  // map (left) and details + median (right)
  { const H = DETAILS_H, LW = 114, RX = M + LW + 4, RW = CW - LW - 4;
    card(M, y, LW, H);
    T(R.mapTitle, M + 4, y + 5.6, 9.5, 'bold', C.ink);
    if (R.mapImg) { const iw = LW - 6, ih = Math.min(H - 16, iw * R.mapImg.height / R.mapImg.width); doc.addImage(R.mapImg.dataUrl, 'JPEG', M + 3, y + 8, iw, ih); }
    else T(L('Map unavailable'), M + LW / 2, y + H / 2, 9, 'normal', C.muted, { align: 'center' });
    T(fit(R.mapCaption || '', LW - 8, 7.5, 'normal'), M + 4, y + H - 2.8, 7.5, 'normal', C.text2);
    card(RX, y, RW, H);
    let ry = y + 5.6;
    T(L('Details'), RX + 4, ry, 9.5, 'bold', C.ink); ry += 4.6;
    R.details.forEach(([k, v]) => {
      T(safe(k), RX + 4, ry, 7.5, 'normal', C.muted);
      T(fit(v, RW - 34, 7.5, 'bold'), RX + RW - 4, ry, 7.5, 'bold', C.ink, { align: 'right' });
      ry += 4.1;
    });
    ry += 0.8; doc.setDrawColor(...C.line); doc.line(RX + 4, ry - 2.6, RX + RW - 4, ry - 2.6);
    label(R.median.label.toUpperCase(), RX + 4, ry + 0.8);
    const mv = R.median.value;
    T(has(mv) ? Number(mv).toFixed(1) : '-', RX + RW - 4, ry + 1.2, 11, 'bold', col(mv), { align: 'right' });
    ry += 4.2;
    T(fit(R.median.sub, RW - 8, 7, 'normal'), RX + 4, ry, 7, 'normal', C.muted); ry += 3.6;
    (R.slots || []).forEach(s => {
      T(safe(s.label), RX + 4, ry + 1.3, 7, s.current ? 'bold' : 'normal', C.ink);
      bar(RX + 22, ry - 0.2, RW - 36, has(s.value) ? Number(s.value) : 0, col(s.value), 1.5);
      T(has(s.value) ? Number(s.value).toFixed(0) : '-', RX + RW - 4, ry + 1.3, 7, 'bold', has(s.value) ? C.ink : C.muted, { align: 'right' });
      ry += 3.7;
    });
    y += H + 3; }

  // parameters
  T(R.paramsTitle, M, y + 4, 10.5, 'bold', C.ink);
  T(L('Score x weight = points; the points add up to the total out of 100.'), PW - M, y + 4, 7.5, 'normal', C.muted, { align: 'right' });
  y += 7;
  R.params.forEach((p, i) => {
    const nl = noteLines[i];
    const H = PARAM_BASE + (nl.length ? nl.length * NOTE_LH + 0.6 : 0) - 1.2;
    if (i % 2 === 0) { doc.setFillColor(...C.soft); doc.rect(M, y - 0.6, CW, H + 1.2, 'F'); }
    const rgb = col(p.score), bx = M + 3;
    doc.setFillColor(...rgb); doc.roundedRect(bx, y + 0.8, 13, 6.2, 3.1, 3.1, 'F');
    T(has(p.score) ? String(Number(p.score)) : '-', bx + 6.5, y + 5, 9.5, 'bold', C.white, { align: 'center' });
    const tx = bx + 16, rightW = 30, tw = CW - (tx - M) - rightW - 3;
    T(fit(p.name, tw, 8.8, 'bold'), tx, y + 3.4, 8.8, 'bold', C.ink);
    T(fit(p.level || 'Not rated', tw, 7.6, 'normal'), tx, y + 7, 7.6, 'normal', C.text2);
    T(p.right || '', PW - M - 3, y + 3.4, 8.8, 'bold', C.ink, { align: 'right' });
    T(L(`${p.weight}% weight`), PW - M - 3, y + 7, 7, 'normal', C.muted, { align: 'right' });
    if (nl.length) T(nl, tx, y + 10.3, 7.5, 'italic', C.amber);
    y += H + 1.2;
  });
  if (notesCut) { T(L('Some notes are shortened or left out to keep this to one page. All notes are on the website.'), M + 3, y + 2.4, 7, 'italic', C.muted); y += 4; }
  y += 1.5;

  // monsoon
  if (R.monsoon) { const H = 9; card(M, y, CW, H);
    label(L('MONSOON'), M + 4, y + 5.6);
    const ms = R.monsoon.score;
    T(has(ms) ? `${Number(ms).toFixed(0)}/100` : '-', M + 22, y + 5.7, 9, 'bold', col(ms));
    T(fit(R.monsoon.text, CW - 48, 7.5, 'normal'), M + 40, y + 5.6, 7.5, 'normal', C.text2);
    y += H + 2; }

  // problems seen (junctions): their own line before the total, so long lists are not cut off
  if (problemsLines.length) { const H = problemsLines.length * 3.4 + 3; card(M, y, CW, H);
    problemsLines.forEach((ln, i) => T(ln, M + 4, y + 4.6 + i * 3.4, 7.5, i === 0 ? 'normal' : 'normal', C.text2));
    y += H + 2; }

  // total
  { const H = 12; card(M, y, CW, H);
    doc.setFillColor(...C.accent); doc.roundedRect(M, y, 1.8, H, 0.9, 0.9, 'F');
    label(L('WEIGHTED TOTAL'), M + 5, y + 4.6);
    T(safe(L(`${getScoreBandLabel(R.score)} ${R.bandWord}`)), M + 5, y + 9, 9.5, 'bold', C.ink);
    T('/ 100', PW - M - 4, y + 8.2, 8.5, 'normal', C.text2, { align: 'right' });
    T(has(R.score) ? Number(R.score).toFixed(1) : '-', PW - M - 14, y + 8.6, 15, 'bold', col(R.score), { align: 'right' });
    bar(M + 62, y + 6, CW - 62 - 34, has(R.score) ? Number(R.score) : 0, col(R.score), 2);
    y += H + 3; }

  // other ratings of the same road or junction
  if (otherRows > 0) {
    const rows = R.others.rows.slice(0, otherRows);
    T(safe(R.others.title), M, y + 3.6, 9.5, 'bold', C.ink);
    y += 6;
    const cols = [M + 2, M + 52, M + 80, M + 100];
    label(L('RATING'), cols[0], y + 2.6); label(L('DATE'), cols[1], y + 2.6); label(L('TIME'), cols[2], y + 2.6); label(L('REVIEWER'), cols[3], y + 2.6);
    T(L('SCORE'), PW - M - 2, y + 2.6, 7, 'bold', C.muted, { align: 'right', charSpace: 0.35 });
    y += 4;
    rows.forEach(r => {
      if (r.current) { doc.setFillColor(...C.accentSoft); doc.rect(M, y, CW, 4.6, 'F'); }
      const st = r.current ? 'bold' : 'normal';
      T(safe(r.id) + (r.current ? `  (${L('this one')})` : ''), cols[0], y + 3.3, 7.5, st, C.ink);
      T(safe(r.date), cols[1], y + 3.3, 7.5, st, C.ink);
      T(safe(r.slot), cols[2], y + 3.3, 7.5, st, C.ink);
      T(fit(r.reviewer, cols[3] - cols[2] + 60, 7.5, st), cols[3], y + 3.3, 7.5, st, C.ink);
      T(has(r.score) ? Number(r.score).toFixed(1) : '-', PW - M - 2, y + 3.3, 7.5, 'bold', col(r.score), { align: 'right' });
      y += 4.6;
    });
    if (R.others.rows.length > rows.length) { T(L(`+ ${R.others.rows.length - rows.length} more on the website`), cols[0], y + 3.2, 7, 'italic', C.muted); y += 4.2; }
    y += 2;
  }

  // method and footer
  const ml = wrap(R.method, CW, 7, 'normal').slice(0, 3);
  T(ml, M, Math.min(y + 2.5, BOTTOM - ml.length * 2.9 + 2.5), 7, 'normal', C.muted);
  T(`${L('Walking Project')}  |  Mumbai State of Walking  |  sow.walkingproject.org`, PW / 2, PH - 7, 7.5, 'normal', C.muted, { align: 'center' });
  if (needsCanvas) {
    const pdf = new JsPdf({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    try { pdf.setProperties({ title: R.docTitle, subject: R.subject, author: 'Walking Project', creator: 'Mumbai State of Walking' }); } catch (_) {}
    pdf.addImage(doc.canvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, PW, PH);
    pdf.__reportFileName = R.fileName.replace(/\.pdf$/, lang === 'en' ? '.pdf' : `_${lang}.pdf`);
    return pdf;
  }
  doc.__reportFileName = R.fileName;
  return doc;
}

async function downloadReportCard(submissionId) {
  const btn = byId('download-report-btn');
  const label = byId('download-report-label');
  const idStr = String(submissionId || btn?.dataset?.submissionId || '').trim();
  if (!idStr) return;
  if (btn?.dataset?.busy === '1') return;
  try {
    if (btn) { btn.dataset.busy = '1'; btn.disabled = true; }
    if (label) label.textContent = 'Preparing PDF...';
    const doc = await buildReportCardPdf(idStr);
    doc.save(doc.__reportFileName);
    showBanner('Report card downloaded.', 'success', 3000);
  } catch (err) {
    showBanner(`Could not create the report card: ${err?.message || err}`, 'warn', 6000);
  } finally {
    if (btn) { btn.dataset.busy = '0'; btn.disabled = false; }
    if (label) label.textContent = 'Download report card';
  }
}

function showSubmitFeedbackCard(message, tone = 'success', opts = {}) {
  const card = byId('submit-feedback-card');
  const textEl = byId('submit-feedback-text');
  if (!card || !textEl) return;
  textEl.textContent = String(message ?? '');
  const reportBtn = byId('download-report-btn');
  if (reportBtn) {
    const reportId = opts && opts.reportSubmissionId ? String(opts.reportSubmissionId) : '';
    reportBtn.dataset.submissionId = reportId;
    reportBtn.classList.toggle('hidden', !reportId);
  }
  const mapBtn = byId('view-on-map-btn');
  if (mapBtn) {
    mapBtn.classList.toggle('hidden', tone !== 'success');
    mapBtn.dataset.submissionId = opts && opts.mapSubmissionId ? String(opts.mapSubmissionId) : '';
  }
  const otherBtn = byId('rate-other-side-btn');
  if (otherBtn) {
    const sid = opts && opts.otherSideFrom ? String(opts.otherSideFrom) : '';
    otherBtn.dataset.submissionId = sid;
    otherBtn.textContent = opts && opts.otherSideLabel ? `Rate the ${opts.otherSideLabel} too` : 'Rate the other side too';
    otherBtn.classList.toggle('hidden', !sid || tone !== 'success');
  }
  card.className = 'rounded-2xl border px-4 py-3.5 text-xs sm:text-sm font-semibold flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 submit-flash ';
  if (tone === 'success') {
    card.className += 'bg-emerald-50 text-emerald-950 border-emerald-300';
  } else if (tone === 'warn') {
    card.className += 'bg-rose-50 text-rose-950 border-rose-300';
  } else {
    card.className += 'bg-audit-accentSoft text-audit-ink border-audit-accent';
  }
  card.classList.remove('hidden');
}

// Takes the reviewer back to the route map when the route is what is missing or invalid.
function focusRouteCard() {
  const card = byId('audit-route-card');
  if (!card) return;
  try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { /* older browsers */ }
  card.style.transition = 'box-shadow 0.3s';
  card.style.boxShadow = '0 0 0 3px #FDC700';
  setTimeout(() => { card.style.boxShadow = ''; }, 2200);
}

function hideSubmitFeedbackCard() {
  const card = byId('submit-feedback-card');
  if (card) card.classList.add('hidden');
}

// Anyone (signed in or not) can submit a new road or rate an existing road.
// Only editing a saved entry needs a signed-in user, so the form is read-only
// only if that session ends while an entry is open for editing.
function isSessionReadOnly() {
  return Boolean(currentSession?.isEditingSavedEntry && !canModerate());
}

// Can the route (A/B pins, start and stop, traced points) be changed?
// New roads: yes. Ratings of an existing road follow that road's line, except when an admin is
// editing a saved rating: admins can redraw any rating's route.
function canEditRoute() {
  if (!currentSession || isSessionReadOnly()) return false;
  if (!currentSession.isExistingRoad) return true;
  return Boolean(currentSession.isEditingSavedEntry && canModerate());
}

function requireSignedInForExistingEdit() {
  if (canModerate()) return true;
  switchView(isSignedIn() ? 'saved' : 'account');
  showBanner(isSignedIn() ? 'Only admins and moderators can edit saved submissions.' : 'Sign in with an admin or moderator account to edit saved submissions.', 'warn', 4500);
  return false;
}

function setSubmitButtonVisualState(state) {
  const btn = byId('submit-audit-btn');
  const spinner = byId('submit-btn-spinner');
  const label = byId('submit-btn-label');
  if (!btn || !spinner || !label) return;

  if (isSessionReadOnly()) {
    btn.disabled = true;
    spinner.classList.add('hidden');
    label.textContent = 'Admin Sign-In Needed';
    btn.classList.remove('bg-emerald-600', 'text-white', 'bg-audit-accent', 'text-audit-ink');
    btn.classList.add('bg-gray-200', 'text-gray-600');
    return;
  }

  btn.classList.remove('bg-gray-200', 'text-gray-600');

  if (state === 'submitting') {
    btn.disabled = true;
    spinner.classList.remove('hidden');
    label.textContent = 'Submitting...';
  } else if (state === 'submitted') {
    btn.disabled = false;
    spinner.classList.add('hidden');
    label.textContent = 'Submitted ✓';
    btn.classList.remove('bg-audit-accent', 'text-audit-ink');
    btn.classList.add('bg-emerald-600', 'text-white');
    setTimeout(() => {
      if (!isSubmittingAudit && !isSessionReadOnly()) {
        label.textContent = 'Submit rating';
        btn.classList.remove('bg-emerald-600', 'text-white');
        btn.classList.add('bg-audit-accent', 'text-audit-ink');
      }
    }, 2200);
  } else {
    btn.disabled = false;
    spinner.classList.add('hidden');
    label.textContent = currentSession?.isEditingSavedEntry ? 'Save Changes' : (pendingFirstSide ? 'Submit both footpaths' : 'Submit rating');
    btn.classList.remove('bg-emerald-600', 'text-white');
    btn.classList.add('bg-audit-accent', 'text-audit-ink');
  }
}

function toggleWeightsInfo() {
  populateWeightsModalBreakdown();
  const panel = byId('weights-info-panel');
  if (!panel) return;
  panel.classList.toggle('hidden', !panel.classList.contains('hidden'));
  syncOverlayBackdropLock();
}

function closeWeightsInfo() {
  const panel = byId('weights-info-panel');
  if (!panel || panel.classList.contains('hidden')) return;
  panel.classList.add('hidden');
  syncOverlayBackdropLock();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeWeightsInfo();
});

function selectRoadSourceMode(mode) {
  roadSourceMode = mode === 'existing' ? 'existing' : 'new';
  waypointPlacementPaused = false;
  hideSubmitFeedbackCard();
  hideBanner();

  appMode = 'audit';
  currentView = 'audit';
  syncModeAndViewVisibility();

  const pickerPanel = byId('existing-road-picker-panel');
  const formContainer = byId('audit-rating-form-container');
  const lockedNotice = byId('existing-road-locked-notice');

  if (roadSourceMode === 'new') {
    showExistingPicker = false;
    currentSession = createBlankSession({
      isExistingRoad: false,
      bypassExistingPicker: false
    });
    if (pickerPanel) pickerPanel.classList.add('hidden');
    if (lockedNotice) lockedNotice.classList.add('hidden');
    if (formContainer) formContainer.classList.remove('hidden');
  } else {
    showExistingPicker = true;
    currentSession = createBlankSession({
      isExistingRoad: true,
      isRatingExistingRoad: true,
      bypassExistingPicker: false
    });
    if (lockedNotice) lockedNotice.classList.add('hidden');
    if (pickerPanel) pickerPanel.classList.remove('hidden');
    if (formContainer) formContainer.classList.add('hidden');
  }

  renderFieldAuditView();
}

function chooseExistingRoadFromList(segId) {
  const seg = (allSegments || []).find(s => s.id === segId);
  if (!seg) return;

  // Same as the sidebar's "Rate this road": blank new entry on the selected road.
  waypointPlacementPaused = false;
  roadSourceMode = 'existing';
  showExistingPicker = false;
  currentSession = buildRatingSessionForSegment(seg, false);

  renderFieldAuditView();
  showBanner(`Rating "${seg.roadName}". Road details and route are locked — set the audit date and timing slot, then score the parameters.`, 'info', 4500);
}

function returnToExistingRoadList() {
  waypointPlacementPaused = false;
  roadSourceMode = 'existing';
  showExistingPicker = true;
  currentSession = createBlankSession({
    isExistingRoad: true,
    isRatingExistingRoad: true,
    bypassExistingPicker: false
  });
  renderFieldAuditView();
}

function resetFreshBlankSession() {
  if (isSessionReadOnly()) {
    requireSignedInForExistingEdit();
    return;
  }

  waypointPlacementPaused = false;
  hideSubmitFeedbackCard();
  hideBanner();

  if (roadSourceMode === 'existing' && currentSession?.isExistingRoad && currentSession?.roadId) {
    const seg = (allSegments || []).find(s => Number(s.roadId) === Number(currentSession.roadId));
    if (seg) {
      currentSession = createBlankSession({
        roadId: seg.roadId,
        isExistingRoad: true,
        isRatingExistingRoad: Boolean(currentSession.isRatingExistingRoad),
        bypassExistingPicker: currentSession.bypassExistingPicker,
        roadName: seg.roadName,
        locality: seg.locality,
        zoning: seg.zoning,
        density: seg.density,
        roadSize: seg.roadSize,
        auditDate: seg.auditDate || getTodayIsoDate(),
        stretchNotes: seg.stretchNotes || '',
        pathCoords: seg.pathCoords,
        timingSlot: currentSession.timingSlot,
        reviewerName: ''
      });
      renderFieldAuditView();
      showBanner('Cleared rating fields for a fresh submission on this existing road.', 'info', 2500);
      return;
    }
  }

  roadSourceMode = 'new';
  showExistingPicker = false;
  currentSession = createBlankSession();
  renderFieldAuditView();
  showBanner('Started a fresh blank new road audit submission.', 'info', 2500);
}

function renderExistingRoadPickerList() {
  const listEl = byId('existing-road-picker-list');
  if (!listEl) return;
  const signedIn = isAuthorizedUser();
  const q = (byId('existing-road-filter-input')?.value || '').trim().toLowerCase();

  const matches = (allSegments || []).filter(seg => {
    if (!seg) return false;
    if (!q) return true;
    return `${seg.roadName || ''} ${seg.locality || ''} ${seg.zoning || ''} ${seg.density || ''} ${seg.roadId ?? ''}`.toLowerCase().includes(q);
  });

  if (matches.length === 0) {
    listEl.innerHTML = `
      <div class="col-span-full rounded-xl border border-dashed border-gray-300 bg-gray-50 p-4 text-center text-xs text-audit-muted">
        No existing roads available. Switch to <strong>New Road</strong> to add one.
      </div>
    `;
    return;
  }

  listEl.innerHTML = matches.map(seg => {
    const med = hasRecordedScore(seg.overallMedian) ? Number(seg.overallMedian) : null;
    const color = med !== null ? scoreToColorHex(med) : '#9CA3AF';
    return `
      <button type="button" onclick="chooseExistingRoadFromList('${escapeAttr(seg.id)}')"
        onmouseenter="highlightPickerRoad('${escapeAttr(seg.id)}', true)" onmouseleave="highlightPickerRoad('${escapeAttr(seg.id)}', false)"
        onfocus="highlightPickerRoad('${escapeAttr(seg.id)}', true)" onblur="highlightPickerRoad('${escapeAttr(seg.id)}', false)"
        class="text-left rounded-xl border border-audit-line bg-white px-3 py-2.5 transition flex items-center gap-3 hover:border-audit-accent hover:bg-audit-accentSoft/60 focus:outline-none focus:ring-2 focus:ring-audit-accent">
        <span class="w-1.5 self-stretch rounded-full shrink-0" style="background:${color}"></span>
        <div class="min-w-0 flex-1">
          <div class="text-xs font-extrabold text-audit-ink truncate">${escapeHtml(seg.roadName)}</div>
          <div class="text-[11px] text-audit-muted truncate mt-0.5 flex items-center gap-1.5 min-w-0">${zoningBadgeHtml(normalizeZoningValue(seg.zoning))}<span class="truncate">${escapeHtml(seg.locality)}</span></div>
        </div>
        <div class="text-right shrink-0 tabular-nums">
          <div class="text-sm font-extrabold" style="color:${color}">${med !== null ? med.toFixed(1) : '—'}</div>
          <div class="text-[10px] text-audit-muted">${seg.submissionCount} rating${seg.submissionCount === 1 ? '' : 's'}</div>
        </div>
      </button>
    `;
  }).join('');
  setTimeout(() => drawPickerMap(matches, q), 0);
}

// ---- Map inside the existing-road picker ----
let pickerMap = null;
let pickerLayerGroup = null;
const pickerLines = new Map();
let pickerLastQuery = null;

function drawPickerMap(matches, query = '') {
  const el = byId('existing-road-picker-map');
  if (!el || el.offsetParent === null) return;
  if (!window.L || typeof window.L.map !== 'function') {
    el.innerHTML = '<div class="h-full flex items-center justify-center text-xs text-audit-muted px-4 text-center">The map could not load. Choose a road from the list.</div>';
    return;
  }
  try {
    if (!pickerMap || !el.contains(pickerMap.getContainer())) {
      el.innerHTML = '';
      pickerMap = window.L.map(el, { center: [19.076, 72.855], zoom: 11, zoomControl: true });
      window.L.tileLayer(TILE_CONFIGS.street.url, baseTileOptions(TILE_CONFIGS.street)).addTo(pickerMap);
      pickerLayerGroup = window.L.layerGroup().addTo(pickerMap);
      pickerLastQuery = null;
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver(() => { try { pickerMap.invalidateSize(); } catch (_) {} }).observe(el);
      }
    }
    pickerMap.invalidateSize();
    pickerLayerGroup.clearLayers();
    pickerLines.clear();
    const matchIds = new Set(matches.map(s => s.id));
    const boundsPts = [];
    (allSegments || []).forEach(seg => {
      if (!seg || !Array.isArray(seg.pathCoords) || seg.pathCoords.length < 2) return;
      const pts = seg.pathCoords.length >= 3 ? buildSmoothCurve(seg.pathCoords, 14) : seg.pathCoords;
      const mainLL = pts.map(p => [p.lat, p.lng]);
      const extraLL = (seg.extraPaths || []).map(p => p.map(q => [q.lat, q.lng])).filter(p => p.length >= 2);
      const latLngs = extraLL.length ? [mainLL, ...extraLL] : mainLL;
      const on = matchIds.has(seg.id);
      const med = hasRecordedScore(seg.overallMedian) ? Number(seg.overallMedian) : null;
      const color = scoreToColorHex(med);
      const halo = window.L.polyline(latLngs, { color: '#FFFFFF', weight: 10, opacity: on ? 0.9 : 0.3, lineCap: 'round', interactive: false }).addTo(pickerLayerGroup);
      const line = window.L.polyline(latLngs, { color, weight: 6, opacity: on ? 1 : 0.2, lineCap: 'round' }).addTo(pickerLayerGroup);
      line.bindPopup(`
        <div style="min-width:170px">
          <div style="font-weight:800;font-size:13px;color:#14181F">${escapeHtml(seg.roadName)}</div>
          <div style="font-size:11px;color:#6B7280;margin-top:1px">${escapeHtml(seg.locality)} · ${seg.submissionCount} rating${seg.submissionCount === 1 ? '' : 's'}</div>
          <div style="font-size:18px;font-weight:800;color:${color};margin-top:4px">${med !== null ? med.toFixed(1) : '—'}<span style="font-size:11px;color:#6B7280"> / 100</span></div>
          <button type="button" onclick="chooseExistingRoadFromList('${escapeAttr(seg.id)}')"
            style="margin-top:8px;width:100%;padding:7px 10px;border-radius:10px;background:#FDC700;color:#14181F;font-weight:800;font-size:12px;border:0;cursor:pointer">Rate this road</button>
        </div>`, { closeButton: true });
      line.on('mouseover', () => { line.setStyle({ weight: 9 }); halo.setStyle({ weight: 14 }); });
      line.on('mouseout', () => { line.setStyle({ weight: 6 }); halo.setStyle({ weight: 10 }); });
      pickerLines.set(seg.id, { line, halo, on });
      if (on) [mainLL, ...extraLL].flat().forEach(ll => boundsPts.push(ll));
    });
    if (boundsPts.length && pickerLastQuery !== query) {
      pickerMap.fitBounds(window.L.latLngBounds(boundsPts), { padding: [28, 28], maxZoom: 16 });
    }
    pickerLastQuery = query;
  } catch (err) {
    console.warn('Picker map error:', err);
  }
}

function highlightPickerRoad(segId, on) {
  const entry = pickerLines.get(segId);
  if (!entry) return;
  entry.line.setStyle({ weight: on ? 10 : 6, opacity: on ? 1 : (entry.on ? 1 : 0.2) });
  entry.halo.setStyle({ weight: on ? 15 : 10 });
  if (on) entry.line.bringToFront();
}

let auditMapCanvas = null;
let auditMapResizeBound = false;
let leafletMapInstance = null;
let leafletTileLayer = null;
let leafletLineLayer = null;
let leafletMmrBoundaryLayer = null;
let leafletPointMarkers = [];
let esriTileErrorCount = 0;
let useLeafletEsri = true;
let mapBasemapMode = 'street';

const ESRI_TILE_URLS = {
  street: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  osmFallback: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
};

function getCurrentPathPoints() {
  if (!currentSession) return [];
  return normalizePathCoords(currentSession.pathCoords, currentSession.startCoord, currentSession.stopCoord);
}

function toggleWaypointPointPause() {
  if (!canEditRoute()) return;
  waypointPlacementPaused = !waypointPlacementPaused;
  updateAuditLineSummaryDom();
  showBanner(
    waypointPlacementPaused
      ? 'Paused. Press Resume under the map to keep adding points.'
      : 'Waypoint placement resumed. Click inside MMR to add waypoints.',
    'info',
    2500
  );
}

function appendAuditWaypoint(rawPt) {
  if (!canEditRoute()) return;
  if (waypointPlacementPaused) {
    showBanner('Paused. Press Resume under the map to add more points.', 'info', 2500);
    return;
  }
  const clicked = sanitizeCoordPoint(rawPt);
  if (!clicked) return;

  if (!isPointWithinMMR(clicked)) {
    showBanner('Selected location is outside the Mumbai Metropolitan Region (MMR). Please click inside MMR.', 'warn', 3500);
    return;
  }

  const pts = getCurrentPathPoints();
  const prev = pts.length > 0 ? pts[pts.length - 1] : null;
  if (prev && prev.lat === clicked.lat && prev.lng === clicked.lng) return;
  if (pts.length >= MAX_WAYPOINTS) {
    showBanner(`Maximum limit of ${MAX_WAYPOINTS} waypoints reached.`, 'warn', 3500);
    return;
  }
  pts.push(clicked);
  const capped = capRouteLength(pts);
  if (capped.cut) {
    showBanner(ONE_KM_MSG, 'warn', 6000);
    if (capped.pts.length < pts.length) {
      // Already at 1 km: nothing more to add. Otherwise the new point is pulled back to the 1 km mark.
      if (capped.pts.length === pts.length - 1) return;
    }
    pts.splice(0, pts.length, ...capped.pts);
  }
  markAuditFormDirty();
  currentSession.pathCoords = pts;
  currentSession.startCoord = pts[0];
  currentSession.stopCoord = pts.length > 1 ? pts[pts.length - 1] : null;
  syncAuditMapOverlays(false);
}

function undoLastAuditPoint() {
  if (!canEditRoute()) return;
  const pts = getCurrentPathPoints();
  if (pts.length === 0) return;
  pts.pop();
  markAuditFormDirty();
  currentSession.pathCoords = pts;
  currentSession.startCoord = pts.length > 0 ? pts[0] : null;
  currentSession.stopCoord = pts.length > 1 ? pts[pts.length - 1] : null;
  syncAuditMapOverlays(false);
}

function clearAuditLine() {
  if (!canEditRoute()) return;
  markAuditFormDirty();
  if (typeof resetAddressSearch === 'function') resetAddressSearch();
  currentSession.pathCoords = [];
  currentSession.startCoord = null;
  currentSession.stopCoord = null;
  syncAuditMapOverlays(false);
}

function updateBasemapToggleButtonText() {
  const btn = byId('map-layer-toggle-btn');
  if (btn) btn.textContent = mapBasemapMode === 'satellite' ? 'Street map' : 'Satellite';
}

function applyTileLayerToLeafletMap(map) {
  if (!map || !window.L) return;
  if (leafletTileLayer) {
    try { map.removeLayer(leafletTileLayer); } catch (_) {}
    leafletTileLayer = null;
  }
  const isSat = mapBasemapMode === 'satellite';
  const primaryUrl = isSat ? ESRI_TILE_URLS.satellite : ESRI_TILE_URLS.street;
  const attribution = isSat ? TILE_CONFIGS.satellite.attribution : TILE_CONFIGS.street.attribution;

  try {
    const esriLayer = window.L.tileLayer(primaryUrl, baseTileOptions(isSat ? TILE_CONFIGS.satellite : TILE_CONFIGS.street, { keepBuffer: 2, attribution }));
    esriLayer.on('tileerror', () => {
      esriTileErrorCount += 1;
      if (esriTileErrorCount >= 4 && useLeafletEsri) {
        try { map.removeLayer(esriLayer); } catch (_) {}
        const osmFallback = window.L.tileLayer(ESRI_TILE_URLS.osmFallback, { maxZoom: MAP_MAX_ZOOM, maxNativeZoom: 17, keepBuffer: 2, attribution: 'Tiles &copy; Esri' });
        osmFallback.on('tileerror', () => { useLeafletEsri = false; syncAuditMapOverlays(false); });
        osmFallback.addTo(map);
        leafletTileLayer = osmFallback;
      }
    });
    esriLayer.addTo(map);
    leafletTileLayer = esriLayer;
  } catch (_) {}
}

function toggleMapBasemapMode() {
  mapBasemapMode = mapBasemapMode === 'street' ? 'satellite' : 'street';
  esriTileErrorCount = 0;
  updateBasemapToggleButtonText();
  useLeafletEsri = true;
  const map = ensureLeafletEsriMap();
  if (map) { applyTileLayerToLeafletMap(map); syncLeafletMapOverlays(false); }
  else syncAuditMapOverlays(false);
}

function updateAuditLineSummaryDom() {
  const stopEl = byId('stop-coord-display');
  const lenEl = byId('line-length-display');
  const instrEl = byId('map-click-instruction');
  const mapEl = byId('audit-line-map');
  const layerBtn = byId('map-layer-toggle-btn');
  const undoBtn = byId('undo-point-btn');
  const clearBtn = byId('clear-line-btn');
  const stopToggleBtn = byId('stop-point-toggle-btn');
  const pts = getCurrentPathPoints();
  const lastPt = pts.length > 1 ? pts[pts.length - 1] : null;
  const distMeters = computePathLengthMeters(pts);
  const locked = !canEditRoute();

  if (layerBtn) layerBtn.disabled = false;
  if (mapEl) {
    mapEl.classList.toggle('path-locked', locked);
    mapEl.classList.toggle('path-paused', !locked && waypointPlacementPaused);
  }
  if (undoBtn) { undoBtn.disabled = locked || isPinMode(); undoBtn.classList.toggle('hidden', isPinMode()); }
  if (clearBtn) clearBtn.disabled = locked;

  if (stopToggleBtn) {
    stopToggleBtn.disabled = locked || isPinMode();
    stopToggleBtn.classList.toggle('hidden', isPinMode());
    stopToggleBtn.setAttribute('aria-pressed', waypointPlacementPaused ? 'true' : 'false');
    stopToggleBtn.textContent = waypointPlacementPaused ? 'Resume' : 'Pause';
  }

  if (stopEl) {
    stopEl.textContent = isPinMode() ? '' : ` · ${pts.length} of ${MAX_WAYPOINTS} point${pts.length === 1 ? '' : 's'}`;
  }
  if (lenEl) {
    lenEl.textContent = distMeters === null
      ? '—'
      : (distMeters >= 1000 ? `${(distMeters / 1000).toFixed(2)} km` : `${distMeters} m`);
  }
  if (instrEl) {
    if (isSessionReadOnly()) {
      instrEl.textContent = `Saved route (${pts.length} points). Admin sign-in needed to edit.`;
    } else if (!canEditRoute()) {
      instrEl.textContent = `This road's route is fixed (${pts.length} points).`;
    } else if (currentSession?.isEditingSavedEntry && routeMethod === 'trace') {
      instrEl.textContent = 'Admin edit: tap to add points, or press "Use A and B pins" to redraw the start and stop.';
    } else if (waypointPlacementPaused) {
      instrEl.textContent = 'Paused. Press Resume under the map to keep adding points.';
    } else if (pts.length === 0) {
      instrEl.textContent = routeMethod === 'live' ? 'Walk the stretch with this screen open; your route is drawn from GPS.'
        : routeMethod === 'search' ? 'Search where you started and where you stopped.'
        : (routeMethod === 'trace' ? 'Tap the map where you started, then along the road to where you stopped.' : (addrPicks.start ? 'Now tap where you stopped (B).' : 'Tap the road where you started (A), then where you stopped (B).'));
    } else if (pts.length >= MAX_WAYPOINTS) {
      instrEl.textContent = `Maximum of ${MAX_WAYPOINTS} points reached.`;
    } else if (pts.length === 1) {
      instrEl.textContent = 'Start placed. Tap along the road to follow its bends.';
    } else {
      instrEl.textContent = isPinMode() ? 'Check the line follows your road; drag A or B to adjust.' : 'Keep tapping to extend the route, or move on when it matches the road you walked.';
    }
  }
}

function ensureLeafletEsriMap() {
  const container = byId('audit-line-map');
  if (!container || typeof window.L === 'undefined' || typeof window.L.map !== 'function' || !useLeafletEsri) return null;
  try {
    const existingContainer = leafletMapInstance && typeof leafletMapInstance.getContainer === 'function'
      ? leafletMapInstance.getContainer()
      : null;
    if (!existingContainer || !container.contains(existingContainer)) {
      container.innerHTML = '';
      auditMapCanvas = null;
      esriTileErrorCount = 0;
      const map = window.L.map(container, { center: [19.076, 72.855], zoom: 11, zoomControl: true });
      applyTileLayerToLeafletMap(map);
      map.on('click', e => {
        if (isSessionReadOnly()) return;
        if (!e || !e.latlng) return;
        if (routeMethod === 'live' && liveWalk && ['waiting', 'tracking', 'paused', 'matching'].includes(liveWalk.state)) return;
        if (isPinMode()) { placeRoutePinFromMap({ lat: e.latlng.lat, lng: e.latlng.lng }); return; }
        appendAuditWaypoint({ lat: e.latlng.lat, lng: e.latlng.lng });
      });
      leafletMapInstance = map;
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver(() => { try { map.invalidateSize(); } catch (_) {} }).observe(container);
      }
    }
    setTimeout(() => {
      if (leafletMapInstance) {
        try { leafletMapInstance.invalidateSize(); } catch (_) {}
      }
    }, 30);
    return leafletMapInstance;
  } catch (_) {
    leafletMapInstance = null;
    return null;
  }
}

// While tracing a new road: roads already rated, in blue, under the route being traced.
// They don't catch clicks, so tapping on them still places a point.
let leafletExistingRoadLayers = [];
function drawExistingRoadsOnAuditMap(map, pts) {
  leafletExistingRoadLayers.forEach(l => { try { map.removeLayer(l); } catch (_) {} });
  leafletExistingRoadLayers = [];
  const legend = byId('existing-roads-legend');
  const showRoads = Boolean(currentSession && !currentSession.isExistingRoad && !currentSession.isEditingSavedEntry && !isSessionReadOnly());
  if (legend) { legend.classList.toggle('hidden', !showRoads || !(allSegments || []).length); legend.classList.toggle('flex', showRoads && (allSegments || []).length > 0); }
  if (!showRoads || !window.L) return;
  const overlapping = new Set(pendingOverlaps().map(o => o.seg.id));
  (allSegments || []).forEach(seg => {
    const lines = segmentLines(seg).map(l => (l.length >= 3 && l === seg.pathCoords ? buildSmoothCurve(l, 14) : l).map(p => [p.lat, p.lng]));
    if (!lines.length) return;
    const hit = overlapping.has(seg.id);
    const layer = window.L.polyline(lines.length > 1 ? lines : lines[0], {
      color: '#3B82F6', weight: hit ? 7 : 5, opacity: hit ? 0.85 : 0.45, lineCap: 'round', lineJoin: 'round', interactive: false
    }).addTo(map);
    if (hit) layer.bindTooltip(`${seg.roadName} (already rated)`, { permanent: true, direction: 'center', className: 'existing-road-label' }).openTooltip();
    leafletExistingRoadLayers.push(layer);
  });
}

function clearLeafletPathOverlays(map) {
  if (leafletLineLayer && map) { try { map.removeLayer(leafletLineLayer); } catch (_) {} }
  leafletLineLayer = null;
  if (leafletMmrBoundaryLayer && map) { try { map.removeLayer(leafletMmrBoundaryLayer); } catch (_) {} }
  leafletMmrBoundaryLayer = null;
  leafletPointMarkers.forEach(m => { if (map) { try { map.removeLayer(m); } catch (_) {} } });
  leafletPointMarkers = [];
}

function syncLeafletMapOverlays(fitToLine = false) {
  const map = ensureLeafletEsriMap();
  if (!map || !window.L) return false;
  try {
    clearLeafletPathOverlays(map);

    leafletMmrBoundaryLayer = window.L.polygon(MMR_POLYGON, {
      color: '#D97706',
      weight: 2,
      dashArray: '6 6',
      fillColor: '#FDC700',
      fillOpacity: 0.04,
      interactive: false
    }).addTo(map);

    const pts = getCurrentPathPoints();
    const boundsPts = pts.map(p => [p.lat, p.lng]);

    drawExistingRoadsOnAuditMap(map, pts);

    if (pts.length >= 2) {
      const smoothPts = buildSmoothCurve(pts, 14).map(p => [p.lat, p.lng]);
      leafletLineLayer = window.L.polyline(smoothPts, { color: '#14181F', weight: 4, smoothFactor: 1 }).addTo(map);
    }
    const pinMode = isPinMode() && canEditRoute();
    if (pinMode) {
      ['start', 'stop'].forEach(which => {
        const p = addrPicks[which];
        if (!p || !Number.isFinite(p.lat)) return;
        const m = window.L.marker([p.lat, p.lng], { draggable: true, icon: routePinIcon(which), keyboard: true, title: which === 'start' ? 'Start: drag to move' : 'Stop: drag to move', zIndexOffset: 1000 });
        m.bindTooltip(which === 'start' ? 'Start · drag to move' : 'Stop · drag to move', { direction: 'top', offset: [0, -30] });
        m.on('dragend', ev => moveRoutePin(which, ev.target.getLatLng(), ev.target));
        m.addTo(map);
        leafletPointMarkers.push(m);
        boundsPts.length || boundsPts.push([p.lat, p.lng]);
      });
    }
    if (!pinMode) pts.forEach((pt, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === pts.length - 1 && pts.length > 1;
      const marker = window.L.circleMarker([pt.lat, pt.lng], {
        radius: isFirst || isLast ? 7 : 5,
        color: isLast ? '#FFFFFF' : '#14181F',
        weight: 2.2,
        fillColor: isFirst ? '#FDC700' : (isLast ? '#14181F' : '#FFF8D6'),
        fillOpacity: 1
      });
      if (isFirst) marker.bindTooltip('Start', { permanent: true, direction: 'top' });
      else if (isLast) marker.bindTooltip('Stop', { permanent: true, direction: 'bottom' });
      else marker.bindTooltip(`Bend ${idx}`, { direction: 'top' });
      marker.addTo(map);
      leafletPointMarkers.push(marker);
    });

    if (fitToLine && boundsPts.length >= 2) map.fitBounds(boundsPts, { padding: [28, 28], maxZoom: 16 });
    else if (fitToLine && boundsPts.length === 1) map.setView(boundsPts[0], Math.max(map.getZoom(), 14));
    drawSideFootpathsOnAuditMap();
    return true;
  } catch (_) {
    return false;
  }
}

// ---- Admin: overlapping roads ----
let overlapDecisions = new Set();      // "a|b" pairs marked keep both
let overlapDecisionsState = 'idle';    // idle | loading | ok | missing

async function loadOverlapDecisions() {
  if (!isAdminUser() || !isSupabaseReady()) return;
  overlapDecisionsState = 'loading';
  try {
    const { data, error } = await withTimeout(supabaseClient.from('road_overlap_decisions').select('road_a, road_b, decision'), 15000, 'Overlaps');
    if (error) throw error;
    overlapDecisions = new Set((Array.isArray(data) ? data : []).map(r => `${Number(r.road_a)}|${Number(r.road_b)}`));
    overlapDecisionsState = 'ok';
  } catch (err) {
    overlapDecisionsState = 'missing';
  }
  refreshAdminOverlaps();
}

function refreshAdminOverlaps() {
  const slot = byId('admin-overlaps-slot');
  if (slot) slot.innerHTML = buildAdminOverlapsHtml();
}

function pairKey(a, b) { const x = Number(a), y = Number(b); return x < y ? `${x}|${y}` : `${y}|${x}`; }

function findOverlappingRoadPairs() {
  const segs = (allSegments || []).filter(s => segmentLines(s).length);
  const boxes = segs.map(s => bboxXY(segmentLines(s).map(l => l.map(toXY)), OVERLAP_NEAR_M));
  const pairs = [];
  for (let i = 0; i < segs.length; i++) {
    for (let k = i + 1; k < segs.length; k++) {
      if (!bboxesTouch(boxes[i], boxes[k])) continue;
      const a = segs[i], b = segs[k];
      if (overlapDecisions.has(pairKey(a.roadId, b.roadId))) continue;
      const shareA = overlapShare(a.pathCoords, segmentLines(b));
      const shareB = overlapShare(b.pathCoords, segmentLines(a));
      if (Math.max(shareA, shareB) >= OVERLAP_WARN_SHARE) pairs.push({ a, b, shareA, shareB });
    }
  }
  return pairs.sort((p, q) => Math.max(q.shareA, q.shareB) - Math.max(p.shareA, p.shareB));
}

function buildAdminOverlapsHtml() {
  if (isInitialDataLoading) return '<div class="py-4 flex items-center justify-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Checking roads…</div>';
  const pairs = findOverlappingRoadPairs();
  const note = overlapDecisionsState === 'missing'
    ? '<div class="text-[11px] text-audit-muted">"Keep both" choices are only remembered in this browser until the latest supabase-setup.sql is run (it adds the road_overlap_decisions table).</div>'
    : '';
  if (!pairs.length) return '<div class="rounded-xl border border-dashed border-gray-300 py-4 text-center text-xs text-audit-muted">No overlapping roads.</div>' + note;
  const roadLabel = s => `<span class="font-extrabold text-audit-ink">${escapeHtml(s.roadName)}</span> <span class="text-audit-muted">#${s.roadId} · ${escapeHtml(s.locality)} · ${s.submissionCount} rating${s.submissionCount === 1 ? '' : 's'}</span>`;
  return pairs.map(({ a, b, shareA, shareB }) => {
    // Suggest keeping the road with more ratings
    const [keep, fold] = b.submissionCount > a.submissionCount ? [b, a] : [a, b];
    return `
      <div class="rounded-xl border border-audit-line p-3 sm:p-3.5 space-y-2">
        <div class="text-xs space-y-0.5">
          <div>${roadLabel(a)}</div>
          <div>${roadLabel(b)}</div>
          <div class="text-[11px] text-audit-muted tabular-nums">${Math.round(shareA * 100)}% of #${a.roadId} runs along #${b.roadId}; ${Math.round(shareB * 100)}% of #${b.roadId} runs along #${a.roadId}.</div>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button type="button" onclick="showOverlapPairOnMap(${a.roadId}, ${b.roadId})" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">View on map</button>
          <button type="button" onclick="mergeRoads(${fold.roadId}, ${keep.roadId})" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Merge into ${escapeHtml(keep.roadName)} #${keep.roadId}</button>
          <button type="button" onclick="mergeRoads(${keep.roadId}, ${fold.roadId})" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white text-audit-slate border border-gray-300 hover:bg-gray-50 transition">Merge into #${fold.roadId} instead</button>
          <button type="button" onclick="keepBothRoads(${a.roadId}, ${b.roadId})" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white text-audit-slate border border-gray-300 hover:bg-gray-50 transition">Keep both</button>
        </div>
      </div>`;
  }).join('') + note;
}

function showOverlapPairOnMap(idA, idB) {
  const segA = (allSegments || []).find(s => Number(s.roadId) === Number(idA));
  const segB = (allSegments || []).find(s => Number(s.roadId) === Number(idB));
  if (!segA) return;
  switchAppMode('dashboard');
  setTimeout(() => {
    selectSegment(segA.id, false);
    try {
      const pts = [...segmentLines(segA), ...(segB ? segmentLines(segB) : [])].flat().map(p => [p.lat, p.lng]);
      if (leafletMap && window.L && pts.length) leafletMap.fitBounds(window.L.latLngBounds(pts), { padding: [40, 40], maxZoom: 17 });
    } catch (_) {}
  }, 150);
}

async function keepBothRoads(idA, idB) {
  if (!isAdminUser()) return;
  const key = pairKey(idA, idB);
  const [a, b] = key.split('|').map(Number);
  overlapDecisions.add(key);
  refreshAdminOverlaps();
  if (!isSupabaseReady()) return;
  try {
    const { error } = await supabaseClient.from('road_overlap_decisions').insert({ road_a: a, road_b: b, decision: 'keep_both' });
    if (error && !/duplicate|unique/i.test(String(error.message || ''))) throw error;
    showBanner(`Roads #${a} and #${b} will be kept as separate roads.`, 'success', 3500);
  } catch (err) {
    overlapDecisionsState = 'missing';
    refreshAdminOverlaps();
    showBanner('Kept for now, but the choice could not be saved to the database (run the latest supabase-setup.sql).', 'warn', 6000);
  }
}

// Move every rating of one road onto another. Ratings keep their own scores and traced routes.
async function mergeRoads(fromId, intoId) {
  if (!isAdminUser()) return;
  const from = (allSegments || []).find(s => Number(s.roadId) === Number(fromId));
  const into = (allSegments || []).find(s => Number(s.roadId) === Number(intoId));
  if (!from || !into) return;
  const ok = await requestUserConfirmation(
    'Merge roads?',
    `Move all ${from.submissionCount} rating${from.submissionCount === 1 ? '' : 's'} of "${from.roadName}" (#${from.roadId}) onto "${into.roadName}" (#${into.roadId})? Scores stay the same; road #${from.roadId} disappears from the map.`,
    { confirmLabel: 'Merge', cancelLabel: 'Cancel', tone: 'neutral' });
  if (!ok) return;
  const saved = loadSavedSubmissions();
  const moved = [];
  const next = saved.map(item => {
    const sub = item.submission;
    if (!sub || Number(sub.roadId) !== Number(fromId)) return item;
    const updated = normalizeSubmission({ ...sub, roadId: into.roadId, roadName: into.roadName, locality: into.locality });
    moved.push(updated);
    return { ...item, submission: updated };
  });
  writeSavedSubmissions(next);
  allSegments = rebuildSegmentsFromSubmissions(next);
  persistSegmentsToStorage(allSegments);
  const target = allSegments.find(s => Number(s.roadId) === Number(into.roadId));
  const median = target && hasRecordedScore(target.overallMedian) ? Number(target.overallMedian) : null;
  let failed = 0;
  for (const sub of moved) {
    const res = await upsertSubmissionToSupabase(sub, median, true);
    if (!res.ok) failed += 1;
  }
  applyFiltersAndRender();
  refreshAdminOverlaps();
  if (currentView === 'saved') renderSavedRoadsView();
  showBanner(failed
    ? `Merged here, but ${failed} of ${moved.length} rating${moved.length === 1 ? '' : 's'} could not be saved to the database.`
    : `Merged ${moved.length} rating${moved.length === 1 ? '' : 's'} into "${into.roadName}" (#${into.roadId}).`, failed ? 'warn' : 'success', 6000);
}

// =======================================================================
// STEP-BY-STEP RATING FORM: Where → About the road → Rate → Check & submit
// =======================================================================
const WIZARD_STEPS = [
  { n: 1, label: 'Where', short: 'Where' },
  { n: 2, label: 'About the road', short: 'About' },
  { n: 3, label: 'Rate', short: 'Rate' },
  { n: 4, label: 'Check & submit', short: 'Check' }
];
let wizardStep = 1;
const wizardSeenSessions = new WeakSet();
let paramExpanded = new Set();    // finished parameters the reviewer reopened
let paramNotesOpen = new Set();   // parameters whose note box is open

function initialWizardStep(session) {
  if (!session) return 1;
  if (session.sideRole === 'other') return 3;                          // second footpath: straight to rating
  if (session.isExistingRoad && !session.isEditingSavedEntry) return 2; // road and route already known
  return 1;
}

// Called whenever the form renders: a new rating starts at its first step
function syncWizardWithSession() {
  if (!currentSession) return;
  const canTrace = canEditRoute();
  byId('route-method-toggle')?.classList.toggle('hidden', !canTrace);
  byId('route-trace-btn')?.classList.toggle('hidden', !canTrace);
  if (!canTrace && routeMethod === 'search') setRouteMethod('map');
  if (!wizardSeenSessions.has(currentSession)) {
    wizardSeenSessions.add(currentSession);
    resetAddressSearch();
    // A saved line being edited keeps its hand-placed points; new ratings start with A and B pins
    setRouteMethod(getCurrentPathPoints().length >= 2 && currentSession.isEditingSavedEntry ? 'trace' : 'map');
    wizardStep = initialWizardStep(currentSession);
    if (!currentSession.pairedWithFirst) pendingFirstSide = null;  // a different rating: drop any waiting footpath
    paramExpanded = new Set();
    paramNotesOpen = new Set(Object.keys(currentSession.notes || {}).filter(k => String(currentSession.notes[k] || '').trim()));
  }
  applyWizardStep();
}

function applyWizardStep() {
  const body = byId('audit-form-body');
  if (!body) return;
  body.querySelectorAll('[data-step]').forEach(el => {
    const steps = String(el.dataset.step).split(/\s+/).map(Number);
    el.classList.toggle('step-hidden', !steps.includes(wizardStep));
  });
  // Step 2 has no map, so its card can use the full width
  const card = byId('audit-details-card');
  if (card) { card.classList.toggle('lg:col-span-5', wizardStep !== 2); card.classList.toggle('lg:col-span-12', wizardStep === 2); }
  renderWizardStepper();
  renderWizardNav();
  byId('wizard-nav')?.classList.toggle('step-hidden', wizardStep === WIZARD_STEPS.length);
  if (wizardStep === 4) { renderReviewSummary(); updateSubmitLabelForOtherSide(); }
  if (wizardStep === 3) { renderMonsoonCard('street'); renderActiveContextHeading(); }
  if (wizardStep === 1) setTimeout(() => { try { leafletMapInstance?.invalidateSize(); } catch (_) {} }, 60);
}

function scrollParentOf(el) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return window;
}

function wizardGoTo(n, opts = {}) {
  if (opts.scroll !== false) hideBanner();
  wizardStep = Math.max(1, Math.min(WIZARD_STEPS.length, Number(n) || 1));
  applyWizardStep();
  if (opts.scroll !== false) {
    // The stepper is sticky, so measure the form it sits in: a stuck stepper always reads 0 from the top.
    const top = byId('wizard-stepper');
    const anchor = top && top.parentElement;
    if (anchor) {
      const scroller = scrollParentOf(anchor);
      const y = anchor.getBoundingClientRect().top - (scroller === window ? 0 : scroller.getBoundingClientRect().top);
      const cur = scroller === window ? window.scrollY : scroller.scrollTop;
      const target = Math.max(0, y + cur - 8);
      if (target < cur) (scroller === window ? window : scroller).scrollTo({ top: target, behavior: 'smooth' });
    }
  }
}

// Bring the step that holds an element into view (used when a check fails)
function wizardShowStepFor(el) {
  const holder = el && el.closest ? el.closest('[data-step]') : null;
  if (!holder) return;
  const steps = String(holder.dataset.step).split(/\s+/).map(Number);
  if (!steps.includes(wizardStep)) wizardGoTo(steps[0], { scroll: false });
}

function syncFormInputsToSession() {
  if (!currentSession || isSessionReadOnly()) return;
  const v = id => byId(id)?.value;
  if (byId('input-road-name')) currentSession.roadName = v('input-road-name');
  if (byId('input-audit-date') && v('input-audit-date')) currentSession.auditDate = v('input-audit-date');
  if (byId('input-locality')) currentSession.locality = v('input-locality');
}

function wizardFail(msg, el) {
  showBanner(msg, 'warn');
  if (el) {
    wizardShowStepFor(el);
    setTimeout(() => { try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus?.(); } catch (_) {} }, 60);
  }
  return false;
}

// Checks for one step; the full set still runs again on submit
function validateWizardStep(step) {
  if (!currentSession) return false;
  if (isSessionReadOnly()) return true;
  syncFormInputsToSession();
  if (step === 1) {
    if (!String(currentSession.roadName || '').trim()) return wizardFail('Please enter the street or road name.', byId('input-road-name'));
    if (currentSession.auditDate > getTodayIsoDate()) return wizardFail('The date cannot be in the future.', byId('input-audit-date'));
    const pts = getCurrentPathPoints();
    if (pts.length < 2) return wizardFail('Please trace the stretch you walked: tap the map at the start, along the road, and at the end.', byId('audit-route-card'));
    const mmr = validateRouteWithinMMR(pts);
    if (!mmr.ok) return wizardFail(mmr.message, byId('audit-route-card'));
    if (!currentSession.isExistingRoad && !currentSession.isEditingSavedEntry && (computePathLengthMeters(pts) || 0) > MAX_SEGMENT_M + 5)
      return wizardFail('This stretch is longer than 1 km. Longer roads change along the way, and one score would hide their bad parts. Shorten it (Undo, or move the B pin) and rate the rest as a new stretch.', byId('audit-route-card'));
    const ov = pendingOverlaps()[0];
    if (ov) { renderOverlapWarning(); return wizardFail(`Your route overlaps ${ov.seg.roadName}. Choose "Rate ${ov.seg.roadName} instead" or "It's a different stretch" above the map.`, byId('overlap-warning')); }
    return true;
  }
  if (step === 2) {
    if (!ZONING_OPTIONS.includes(currentSession.zoning)) return wizardFail('Please choose the zoning.', byId('zoning-chips')?.querySelector('button'));
    if (!DENSITY_OPTIONS.includes(currentSession.density)) return wizardFail('Please choose the density level.', byId('select-density'));
    if (!ROAD_SIZE_IDS.includes(currentSession.roadSize)) return wizardFail('Please choose the road size.', byId('select-road-size'));
    if (!TIMING_SLOTS.some(t => t.id === currentSession.timingSlot)) return wizardFail('Please choose the time of day you walked it.', byId('timing-slot-buttons')?.querySelector('button'));
    if (currentSession.sidesAnswered === false) return wizardFail('Please answer: are both sides of the road similar?', byId('road-sides-card'));
    if (currentSession.sideMode === 'one' && !SIDE_LABELS[currentSession.side]) return wizardFail('Please tap the footpath you are rating.', byId('road-sides-field'));
    return true;
  }
  if (step === 3) {
    const monsoonGap = monsoonMissing('street');
    if (monsoonGap.length && !getMissingParameters().length) return wizardFail(`Monsoon conditions: please answer ${monsoonGap.join(', ')}.`, byId('monsoon-card'));
    const missing = getMissingParameters();
    if (missing.length === 1 && missing[0].id === 'personal_safety' && currentSession.safetyDetail?.eyes !== null && currentSession.safetyDetail?.eyes !== undefined && !currentSession.safetyDetail?.lighting) {
      renderParameterCards();
      return wizardFail('Personal safety: please pick the lighting too.', byId('safety-lighting-group'));
    }
    if (missing.length) {
      renderParameterCards();
      return wizardFail(`${missing.length} parameter${missing.length === 1 ? ' is' : 's are'} still to rate: ${missing.map(p => p.name).slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}.`, byId(`param-card-${missing[0].id}`));
    }
    return true;
  }
  return true;
}

let pendingFirstSide = null;  // first footpath, waiting while the opposite one is rated

function shouldOfferOtherSide() {
  return Boolean(currentSession && !pendingFirstSide && !isSessionReadOnly() && !currentSession.isEditingSavedEntry
    && currentSession.sideMode === 'one' && currentSession.sideRole !== 'other' && SIDE_LABELS[currentSession.side]);
}

function wizardNext() {
  if (!validateWizardStep(wizardStep)) return;
  if (wizardStep === 3 && shouldOfferOtherSide()) { openOtherSideModal(); return; }
  wizardGoTo(wizardStep + 1);
}

function wizardBack() {
  // On the opposite footpath's ratings, Back returns to the first footpath
  if (pendingFirstSide && wizardStep === 3) { backToFirstSide(); return; }
  wizardGoTo(wizardStep - 1);
}

function openOtherSideModal() {
  const m = byId('other-side-modal');
  if (!m) { wizardGoTo(4); return; }
  const opp = SIDE_OPPOSITE[currentSession.side];
  const t = byId('other-side-modal-text');
  if (t) t.textContent = opp ? `You rated the footpath ${SIDE_CHIP[currentSession.side].toLowerCase()}. Do you also want to rate the opposite one, ${SIDE_CHIP[opp].toLowerCase()}?` : 'Do you also want to rate the opposite footpath?';
  m.classList.remove('hidden');
  setTimeout(() => byId('other-side-yes')?.focus(), 30);
}
function closeOtherSideModal() { byId('other-side-modal')?.classList.add('hidden'); }

function answerOtherSide(yes) {
  closeOtherSideModal();
  if (!yes) { wizardGoTo(4); return; }
  const first = currentSession;
  syncFormInputsToSession();
  let second;
  try { second = structuredClone(first); } catch (_) { second = JSON.parse(JSON.stringify(first)); }
  second.submissionId = generatePrimaryReviewId();
  second.side = SIDE_OPPOSITE[first.side] || null;
  second.sideRole = 'other';
  second.sideMode = 'one';
  second.sidesAnswered = true;
  second.pairedWithFirst = true;
  clearSideRatings(second);
  pendingFirstSide = first;
  currentSession = second;
  renderFieldAuditView();          // opens on step 3 (its ratings)
  wizardGoTo(3);
  showBanner(`Now the opposite footpath, ${SIDE_CHIP[second.side] ? SIDE_CHIP[second.side].toLowerCase() : ''}. Rate it from scratch: the road details carry over, the ratings start empty.`, 'info', 6000);
}

// The opposite footpath is rated from scratch: road details stay, ratings start empty
function clearSideRatings(session) {
  const { scores, notes } = createEmptyScoresAndNotes();
  session.scores = scores;
  session.notes = notes;
  session.safetyDetail = normalizeSafetyDetail(null);
  session.crossingDetail = normalizeCrossingDetail(null);
  session.shadeDetail = normalizeShadeDetail(null);
  session.accessDetail = normalizeAccessDetail(null);
  session.levelDetail = normalizeLevelDetail(null);
  session.accessChecked = [];
  session.monsoon = {};
  if (session.pedestrianStreet) {
    session.widthBandCode = 'pedestrian';
    session.noFootpath = false;
    session.scores.footpath = computeMatrixWidthScore('pedestrian', session.density);
  } else {
    session.widthBandCode = null;
    session.noFootpath = false;
  }
  return session;
}

function backToFirstSide() {
  if (!pendingFirstSide) return;
  currentSession = pendingFirstSide;
  pendingFirstSide = null;
  renderFieldAuditView();
  wizardGoTo(3);
  showBanner('Back to the first footpath. The opposite footpath\'s answers were not kept.', 'info', 4500);
}

// Tapping a step: going back is always fine; going forward checks the steps in between
function wizardJump(n) {
  if (pendingFirstSide && n < 3) { backToFirstSide(); wizardGoTo(n); return; }
  if (n <= wizardStep) { wizardGoTo(n); return; }
  for (let s = wizardStep; s < n; s++) {
    if (!validateWizardStep(s)) { if (s !== wizardStep) wizardGoTo(s, { scroll: false }); return; }
  }
  wizardGoTo(n);
}

function renderWizardStepper() {
  const box = byId('wizard-stepper');
  if (!box) return;
  const rated = PARAMETERS.length - getMissingParameters().length;
  box.innerHTML = `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs px-3 sm:px-4 py-2.5 space-y-2">
      <ol class="grid grid-cols-4 gap-1.5" aria-label="Steps">
        ${WIZARD_STEPS.map(st => {
          const on = st.n === wizardStep, done = st.n < wizardStep;
          return `<li><button type="button" onclick="wizardJump(${st.n})" ${on ? 'aria-current="step"' : ''}
              class="w-full flex items-center gap-1.5 sm:gap-2 rounded-xl px-1.5 sm:px-2.5 py-1.5 text-left transition ${on ? 'bg-audit-accentSoft ring-1 ring-audit-accent' : 'hover:bg-gray-50'}">
              <span class="w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-extrabold ${done ? 'bg-emerald-600 text-white' : (on ? 'bg-audit-ink text-audit-accent' : 'bg-gray-100 text-audit-slate')}">
                ${done ? '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"></path></svg>' : st.n}
              </span>
              <span class="min-w-0 text-[11px] sm:text-xs font-bold ${on ? 'text-audit-ink' : 'text-audit-slate'} truncate"><span class="sm:hidden">${st.short}</span><span class="hidden sm:inline">${st.label}</span></span>
            </button></li>`;
        }).join('')}
      </ol>
      <div class="flex items-center gap-2">
        <div class="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full bg-audit-accent transition-all" style="width:${Math.round(((wizardStep - 1) / (WIZARD_STEPS.length - 1)) * 100)}%"></div></div>
        <span class="text-[11px] font-semibold text-audit-muted tabular-nums whitespace-nowrap">${wizardStep === 3 ? `${rated} of ${PARAMETERS.length} rated${pendingFirstSide ? ' · opposite footpath' : ''}` : `Step ${wizardStep} of ${WIZARD_STEPS.length}`}</span>
      </div>
    </div>`;
}

function renderWizardNav() {
  const box = byId('wizard-nav');
  if (!box) return;
  const isLast = wizardStep === WIZARD_STEPS.length;
  const next = WIZARD_STEPS[wizardStep];  // the step after this one
  box.innerHTML = `
    <div class="bg-white rounded-2xl border border-audit-line shadow-lg px-3 sm:px-4 py-2.5 flex items-center justify-between gap-3">
      <button type="button" onclick="wizardBack()" ${wizardStep === 1 ? 'disabled' : ''}
        class="px-4 py-2.5 rounded-xl text-sm font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition disabled:opacity-40 disabled:cursor-not-allowed">Back</button>
      ${isLast
        ? `<span class="text-xs text-audit-muted text-right">Check your answers above, then submit.</span>`
        : `<button type="button" onclick="wizardNext()" class="px-5 py-2.5 rounded-xl text-sm font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition shadow-xs">Next: ${escapeHtml(next.label)} →</button>`}
    </div>`;
}

// Step 4: everything at a glance, with links back to each step
function renderReviewSummary() {
  const box = byId('review-summary');
  if (!box || !currentSession) return;
  const s = currentSession;
  const pair = pendingFirstSide ? [pendingFirstSide, currentSession] : null;
  const score = computeSubmissionWeightedScore(s);
  const slot = (TIMING_SLOTS.find(t => t.id === s.timingSlot) || {}).label || '—';
  const edit = n => `<button type="button" onclick="wizardJump(${n})" class="text-xs font-bold text-audit-slate underline hover:text-audit-ink">Edit</button>`;
  const row = (label, value) => `<div class="flex items-baseline justify-between gap-3 py-1.5"><span class="text-xs text-audit-muted">${label}</span><span class="text-sm font-semibold text-audit-ink text-right">${value}</span></div>`;
  // One row per parameter: name and weight, a horizontal bar, then what was picked
  const paramsFor = s => PARAMETERS.map(p => {
    const v = s.scores?.[p.id];
    const has = hasRecordedScore(v);
    const col = has ? scoreToColorHex(Number(v)) : '#9CA3AF';
    let detail;
    if (p.id === 'personal_safety' && s.safetyDetail) {
      const lv = (p.levels || []).find(l => l.score === s.safetyDetail.eyes);
      const lo = SAFETY_LIGHTING_OPTIONS.find(o => o.id === s.safetyDetail.lighting);
      detail = `Lighting: <span class="text-audit-slate font-semibold">${escapeHtml(lo ? lo.label : 'Not picked')}</span>
        <span class="text-gray-300 mx-1">·</span>Eyes on street: <span class="text-audit-slate font-semibold">${escapeHtml(lv ? stripLevelNumber(lv.title) : 'Not picked')}</span>`;
    } else if (p.id === 'level' && s.levelDetail && (s.levelDetail.ramps || s.levelDetail.path)) {
      const r = LEVEL_RAMP_OPTIONS.find(o => o.id === s.levelDetail.ramps), pth = LEVEL_PATH_OPTIONS.find(o => o.id === s.levelDetail.path);
      detail = `On the footpath: <span class="text-audit-slate font-semibold">${escapeHtml(pth ? pth.label : 'Not picked')}</span>
        <span class="text-gray-300 mx-1">·</span>At crossings: <span class="text-audit-slate font-semibold">${escapeHtml(r ? r.label : 'Not picked')}</span>`;
    } else if (p.id === 'accessibility' && s.accessDetail && (s.accessDetail.move || s.accessDetail.sight)) {
      const a = ACCESS_MOVE_OPTIONS.find(o => o.id === s.accessDetail.move), b = ACCESS_SIGHT_OPTIONS.find(o => o.id === s.accessDetail.sight);
      const who = (s.accessChecked || []).map(id => (ACCESS_CHECKED.find(o => o.id === id) || {}).label).filter(Boolean);
      detail = `On wheels: <span class="text-audit-slate font-semibold">${escapeHtml(a ? a.label : 'Not picked')}</span>
        <span class="text-gray-300 mx-1">·</span>Low or no sight: <span class="text-audit-slate font-semibold">${escapeHtml(b ? b.label : 'Not picked')}</span>
        ${who.length ? `<span class="text-gray-300 mx-1">·</span>Checked for: <span class="text-audit-slate font-semibold">${escapeHtml(who.join(', '))}</span>` : ''}`;
    } else if (p.id === 'shade' && s.shadeDetail && (s.shadeDetail.shade || s.shadeDetail.rest)) {
      const sh = SHADE_PART_OPTIONS.find(o => o.id === s.shadeDetail.shade), re = REST_PART_OPTIONS.find(o => o.id === s.shadeDetail.rest);
      detail = `Shade: <span class="text-audit-slate font-semibold">${escapeHtml(sh ? sh.label : 'Not picked')}</span>
        <span class="text-gray-300 mx-1">·</span>Places to rest: <span class="text-audit-slate font-semibold">${escapeHtml(re ? re.label : 'Not picked')}</span>`;
    } else if (p.id === 'intersection' && s.crossingDetail) {
      const lv = crossingAcrossLevels(s.roadSize).find(l => l.score === s.crossingDetail.across);
      const lo = CROSSING_ALONG_OPTIONS.find(o => o.id === s.crossingDetail.along);
      detail = `Across the road: <span class="text-audit-slate font-semibold">${escapeHtml(lv ? stripLevelNumber(lv.title) : 'Not picked')}</span>
        <span class="text-gray-300 mx-1">·</span>Along the way: <span class="text-audit-slate font-semibold">${escapeHtml(lo ? lo.label : (s.crossingDetail.along === 'na' ? 'Not asked' : 'Not picked'))}</span>`;
    } else {
      const label = has ? String(getParamLevelLabel(p, v, s.density, s.safetyDetail, s) || '').replace(/^Width Band:\s*/, '').replace(/^\d+(\.\d+)?\s*·\s*/, '') : 'Not rated';
      detail = escapeHtml(label);
    }
    return `<li class="py-3">
        <div class="flex items-baseline justify-between gap-3">
          <span class="text-sm font-semibold text-audit-ink">${escapeHtml(p.name)} <span class="text-[11px] font-semibold text-audit-muted">${p.weight}%</span></span>
          <span class="text-sm font-extrabold tabular-nums shrink-0" style="color:${col}">${has ? Number(v) : '—'}</span>
        </div>
        <div class="mt-1.5 h-2 rounded-full bg-gray-100 overflow-hidden" role="img" aria-label="${escapeAttr(p.name)}: ${has ? Number(v) : 'not rated'} out of 100">
          <div class="h-full rounded-full" style="width:${has ? Math.max(2, Number(v)) : 0}%;background:${col}"></div>
        </div>
        <div class="mt-1.5 text-xs text-audit-muted leading-snug">${detail}</div>
      </li>`;
  }).join('');
  const scoreCard = (sess, title) => {
    const sc = computeSubmissionWeightedScore(sess);
    return `<div class="bg-white rounded-2xl border-2 shadow-xs px-5 py-4 flex items-center justify-between gap-3" style="border-color:${sc !== null ? scoreToColorHex(sc) : '#E5E7EB'}">
          <div class="min-w-0">
            <div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-slate">${title}</div>
            <div class="text-sm font-semibold text-audit-ink truncate">${escapeHtml(sess.roadName || 'This road')}</div>
            ${sc !== null ? `<span class="inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold text-white" style="background:${scoreToColorHex(sc)}">${escapeHtml(getScoreBandLabel(sc))}</span>` : ''}
          </div>
          <div class="text-right shrink-0"><span class="text-4xl font-extrabold tabular-nums" style="color:${sc !== null ? scoreToColorHex(sc) : '#9CA3AF'}">${sc !== null ? sc.toFixed(1) : '—'}</span><span class="text-sm font-semibold text-audit-muted"> / 100</span></div>
        </div>`;
  };
  const sideTitle = sess => SIDE_CHIP[sess.side] ? `Footpath ${SIDE_CHIP[sess.side].toLowerCase()}` : 'Your rating';
  const params = paramsFor(s);
  box.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div class="lg:col-span-5 space-y-4">
        ${pair ? pair.map(x => scoreCard(x, sideTitle(x))).join('') : scoreCard(s, 'Your rating')}
        <div class="bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3">
          <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">Where</span>${edit(1)}</div>
          ${row('Road', escapeHtml(s.roadName || '—'))}${s.startName || s.stopName ? row('From → to', escapeHtml(`${s.startName || 'A'} → ${s.stopName || 'B'}`)) : ''}${row('Neighbourhood', escapeHtml(s.locality || '—'))}${row('Date', escapeHtml(formatReportDate(s.auditDate)))}
          ${row('Route', `${computePathLengthMeters(getCurrentPathPoints()) || 0} m`)}
        </div>
        <div class="bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3">
          <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">About the road</span>${edit(2)}</div>
          ${row('Zoning', zoningBadgeHtml(normalizeZoningValue(s.zoning)))}${row('Density', escapeHtml(normalizeDensityValue(s.density)))}
          ${row('Road size', escapeHtml(roadSizeShort(s.roadSize) || '—'))}${row('Time of day', escapeHtml(slot))}
          ${pair ? row('Sides', 'Both footpaths, rated separately') : (s.sideMode === 'one' && SIDE_LABELS[s.side] ? row('Side', escapeHtml(sideDescription(s))) : row('Sides', 'Both sides similar'))}
        </div>
      </div>
      <div class="lg:col-span-7 space-y-4"><div class="bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3">
        ${pair ? `
          <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${escapeHtml(sideTitle(pair[0]))}</span>
            <button type="button" onclick="backToFirstSide()" class="text-xs font-bold text-audit-slate underline hover:text-audit-ink" title="Goes back to the first footpath; the opposite footpath's answers are not kept">Edit</button></div>
          <ul class="divide-y divide-gray-100 mt-1">${paramsFor(pair[0])}</ul>
          <div class="flex items-center justify-between mt-4 pt-3 border-t-2 border-audit-line"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${escapeHtml(sideTitle(pair[1]))}</span>${edit(3)}</div>
          <ul class="divide-y divide-gray-100 mt-1">${params}</ul>`
        : `<div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">Ratings</span>${edit(3)}</div>
        <ul class="divide-y divide-gray-100 mt-1">${params}</ul>`}
      </div>
      ${monsoonReviewHtml(s, 'wizardJump(3)')}
      </div>
    </div>`;
}

// ---- Auto-fill ----

// Neighbourhood from the nearest rated road (within 600 m of the traced route), if the box is empty
function maybeSuggestLocality() {
  if (!currentSession || currentSession.isExistingRoad || currentSession.isEditingSavedEntry || isSessionReadOnly()) return;
  const input = byId('input-locality');
  if (!input || String(currentSession.locality || '').trim() || currentSession.localityTouched) return;
  const pts = getCurrentPathPoints();
  if (pts.length < 2) return;
  const mid = toXY(pts[Math.floor(pts.length / 2)]);
  let best = null, bestD = 600;
  (allSegments || []).forEach(seg => {
    if (!seg.locality) return;
    segmentLines(seg).forEach(l => { const d = distToLineXY(mid, l.map(toXY)); if (d < bestD) { bestD = d; best = seg; } });
  });
  if (!best) return;
  currentSession.locality = best.locality;
  currentSession.localitySuggested = true;
  input.value = best.locality;
  updateLocalityNewNote();
  const hint = byId('locality-suggest-note');
  if (hint) hint.classList.remove('hidden');
}

// =======================================================================
// ADDRESS SEARCH: start and stop addresses → a route along the road
// Nominatim (OpenStreetMap) for places; it allows search on request only,
// not as-you-type, so we search when the person presses Search. OSRM for routes.
// =======================================================================
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const OSRM_ROUTE_URL = 'https://router.project-osrm.org/route/v1';
let addrPicks = { start: null, stop: null };
let addrResults = { start: [], stop: [] };
let addrLastSearchAt = 0;
let routeMethod = 'map';

const isPinMode = () => routeMethod !== 'trace';

function toggleTraceByHand() {
  setRouteMethod(routeMethod === 'trace' ? 'map' : 'trace');
}

function setRouteMethod(m) {
  if (liveWalk && ['waiting', 'tracking', 'paused', 'matching'].includes(liveWalk.state) && m !== 'live') {
    showToast('Stop or cancel your walk first.', 'warn');
    return;
  }
  routeMethod = ['search', 'trace', 'live'].includes(m) ? m : 'map';
  const traceBtn = byId('route-trace-btn');
  if (traceBtn) { traceBtn.setAttribute('aria-pressed', routeMethod === 'trace' ? 'true' : 'false'); traceBtn.textContent = routeMethod === 'trace' ? 'Use A and B pins' : 'Trace by hand'; }
  if (routeMethod === 'trace') setAddrStatus('');
  const credit = byId('addr-credit');
  if (credit) credit.textContent = useOlaMaps()
    ? 'A landmark, building or junction works best. Search and routes by Ola Maps.'
    : 'A landmark, building or junction works best. Search by OpenStreetMap, routes by OSRM.';
  byId('address-route')?.classList.toggle('hidden', routeMethod !== 'search');
  byId('route-method-map')?.setAttribute('aria-selected', !['search', 'live'].includes(routeMethod) ? 'true' : 'false');
  byId('route-method-search')?.setAttribute('aria-selected', routeMethod === 'search' ? 'true' : 'false');
  byId('route-method-live')?.setAttribute('aria-selected', routeMethod === 'live' ? 'true' : 'false');
  byId('live-route')?.classList.toggle('hidden', routeMethod !== 'live');
  if (routeMethod === 'live') renderLiveWalk();
  if (isPinMode() && currentSession && !addrPicks.start && !addrPicks.stop) {
    const pts = getCurrentPathPoints();
    if (pts.length >= 2) {
      addrPicks.start = { ...pts[0], name: 'Start of your line' }; setPinInput('start', 'Start of your line');
      addrPicks.stop = { ...pts[pts.length - 1], name: 'End of your line' }; setPinInput('stop', 'End of your line');
    }
  }
  if (currentSession && typeof syncAuditMapOverlays === 'function' && byId('audit-line-map')) { try { syncLeafletMapOverlays(false); } catch (_) {} }
  updateAuditLineSummaryDom();
  if (routeMethod === 'search') setTimeout(() => byId(addrPicks.start ? 'addr-stop-input' : 'addr-start-input')?.focus(), 30);
}

// ---------- Walk it live: draw the route from the phone's GPS while walking ----------
// Positions are kept on the phone (and in this browser, so a reload doesn't lose the walk) and
// only become the route line when the walk is stopped; nothing else about location is saved.
const LIVE_KEY = 'sow_live_walk_v1';
const LIVE_GOOD_FIX_M = 25;     // start once the GPS is this accurate
const LIVE_MAX_ACC_M = 35;      // ignore readings worse than this
const LIVE_MIN_STEP_M = 6;      // ignore jitter smaller than this
const LIVE_MAX_SPEED = Number(window.__SOW_LIVE_MAX_SPEED) || 4;  // m/s; faster jumps are GPS errors (brisk walking is ~1.5)
let liveWalk = null;            // { state, pts, startedAt, lastFix, lastAcc, watchId, msg, tone, matched }
let liveLayers = null, liveTimer = null, liveWakeLock = null;

function liveDist(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function liveLen(pts) { let t = 0; for (let i = 1; i < pts.length; i++) t += liveDist(pts[i - 1], pts[i]); return t; }
function liveSupported() { return !!(navigator.geolocation) && window.isSecureContext !== false; }
function liveSave() {
  try {
    if (!liveWalk || !liveWalk.pts.length) { localStorage.removeItem(LIVE_KEY); return; }
    localStorage.setItem(LIVE_KEY, JSON.stringify({ pts: liveWalk.pts.map(p => ({ lat: p.lat, lng: p.lng, t: p.t, acc: p.acc })), startedAt: liveWalk.startedAt }));
  } catch (_) {}
}
function liveSaved() {
  try {
    const v = JSON.parse(localStorage.getItem(LIVE_KEY) || 'null');
    if (!v || !Array.isArray(v.pts) || v.pts.length < 2 || Date.now() - (v.startedAt || 0) > 3 * 3600 * 1000) return null;
    return v;
  } catch (_) { return null; }
}
async function liveKeepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      if (!liveWakeLock) { liveWakeLock = await navigator.wakeLock.request('screen'); liveWakeLock.addEventListener('release', () => { liveWakeLock = null; }); }
    } else if (!on && liveWakeLock) { await liveWakeLock.release(); liveWakeLock = null; }
  } catch (_) { liveWakeLock = null; }
}
document.addEventListener('visibilitychange', () => {
  if (!liveWalk || !['waiting', 'tracking', 'paused'].includes(liveWalk.state)) return;
  if (document.visibilityState === 'visible') {
    liveKeepAwake(true);
    if (liveWalk.hiddenAt && Date.now() - liveWalk.hiddenAt > 15000) {
      liveWalk.msg = 'GPS stopped while the screen was off or another app was open. Any gap is joined with a straight line.';
      liveWalk.tone = 'warn';
    }
    liveWalk.hiddenAt = null;
    renderLiveWalk();
  } else liveWalk.hiddenAt = Date.now();
});

function liveStartWatching() {
  if (liveWalk.watchId != null) return;
  liveWalk.watchId = navigator.geolocation.watchPosition(onLivePosition, onLiveError, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  liveKeepAwake(true);
  clearInterval(liveTimer);
  liveTimer = setInterval(() => { const el = byId('live-time'); if (el && liveWalk) el.textContent = liveClock(); }, 1000);
}
function liveStopWatching() {
  if (liveWalk && liveWalk.watchId != null) { try { navigator.geolocation.clearWatch(liveWalk.watchId); } catch (_) {} liveWalk.watchId = null; }
  clearInterval(liveTimer); liveTimer = null;
  liveKeepAwake(false);
}
function liveClock() {
  if (!liveWalk || !liveWalk.startedAt) return '0:00';
  const sec = Math.max(0, Math.round((Date.now() - liveWalk.startedAt) / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

function startLiveWalk(resume = false) {
  if (!currentSession || isSessionReadOnly()) return;
  if (!liveSupported()) {
    liveWalk = { state: 'idle', pts: [], msg: "This browser can't use GPS. Use Tap the map or Search addresses instead.", tone: 'warn' };
    renderLiveWalk(); return;
  }
  const saved = resume ? liveSaved() : null;
  liveWalk = { state: saved ? 'tracking' : 'waiting', pts: saved ? saved.pts.map(p => ({ ...p })) : [], startedAt: saved ? saved.startedAt : Date.now(), lastFix: null, lastAcc: null, watchId: null, msg: '', tone: 'info' };
  if (!saved) { try { localStorage.removeItem(LIVE_KEY); } catch (_) {} }
  liveStartWatching();
  liveDraw();
  renderLiveWalk();
}
function onLivePosition(pos) {
  if (!liveWalk || !['waiting', 'tracking', 'paused'].includes(liveWalk.state)) return;
  const c = pos && pos.coords;
  if (!c) return;
  const acc = Math.round(Number(c.accuracy) || 999);
  const p = { lat: Number(c.latitude.toFixed(6)), lng: Number(c.longitude.toFixed(6)), t: pos.timestamp || Date.now(), acc };
  liveWalk.lastFix = p; liveWalk.lastAcc = acc;
  if (!isPointWithinMMR(p)) {
    liveWalk.msg = 'You seem to be outside the Mumbai region, so nothing is being recorded.'; liveWalk.tone = 'warn';
    liveDraw(); renderLiveWalk(); return;
  }
  if (liveWalk.state === 'waiting') {
    if (acc <= LIVE_GOOD_FIX_M) { liveWalk.state = 'tracking'; liveWalk.pts = [p]; liveWalk.startedAt = Date.now(); liveWalk.msg = ''; liveSave(); }
    liveDraw(); renderLiveWalk(); return;
  }
  if (liveWalk.state === 'paused' || acc > LIVE_MAX_ACC_M) { liveDraw(); renderLiveStats(); return; }
  const last = liveWalk.pts[liveWalk.pts.length - 1];
  if (!last) { liveWalk.pts.push(p); liveSave(); liveDraw(); renderLiveStats(); return; }
  const d = liveDist(last, p), dt = (p.t - last.t) / 1000;
  if (d < LIVE_MIN_STEP_M) { liveDraw(); renderLiveStats(); return; }
  if (dt > 0 && dt < 30 && d / dt > LIVE_MAX_SPEED) { liveDraw(); renderLiveStats(); return; }
  liveWalk.pts.push(p);
  liveSave();
  liveDraw();
  if (liveLen(liveWalk.pts) >= MAX_SEGMENT_M) { liveWalk.capped = true; stopLiveWalk(); return; }
  // A good reading clears an earlier "waiting for GPS" note
  if (liveWalk.msg && liveWalk.tone === 'info') { liveWalk.msg = ''; renderLiveWalk(); return; }
  renderLiveStats();
}
function onLiveError(err) {
  if (!liveWalk) return;
  if (err && err.code === 1) {
    liveStopWatching();
    liveWalk.state = 'idle';
    liveWalk.msg = 'Location is blocked for this site. Allow location in your browser settings (the lock or tune icon by the address), then try again.';
    liveWalk.tone = 'warn';
  } else {
    liveWalk.msg = 'Waiting for GPS. Step away from tall buildings or flyovers if you can.';
    liveWalk.tone = 'info';
  }
  renderLiveWalk();
}
function pauseLiveWalk() {
  if (!liveWalk) return;
  if (liveWalk.state === 'tracking') { liveWalk.state = 'paused'; liveWalk.msg = 'Paused. Nothing is recorded until you resume; the line then joins up straight.'; liveWalk.tone = 'info'; }
  else if (liveWalk.state === 'paused') { liveWalk.state = 'tracking'; liveWalk.msg = ''; }
  renderLiveWalk();
}
function cancelLiveWalk() {
  liveStopWatching();
  liveWalk = { state: 'idle', pts: [], msg: '', tone: 'info' };
  try { localStorage.removeItem(LIVE_KEY); } catch (_) {}
  liveDraw();
  renderLiveWalk();
}
async function stopLiveWalk() {
  if (!liveWalk) return;
  liveStopWatching();
  const raw = liveWalk.pts.slice();
  if (raw.length < 2 || liveLen(raw) < 20) {
    liveWalk.state = 'idle';
    liveWalk.msg = 'That walk was too short to draw a route. Walk at least a few buildings along the road, then stop.';
    liveWalk.tone = 'warn';
    liveDraw(); renderLiveWalk(); return;
  }
  liveWalk.state = 'matching'; liveWalk.msg = ''; renderLiveWalk();
  let result = null;
  try { result = await matchWalkToRoad(raw); } catch (_) { result = null; }
  const pts = result && result.pts.length >= 2 ? result.pts : raw.map(p => ({ lat: p.lat, lng: p.lng }));
  if (!applyAddressRoute(pts)) {
    liveWalk.state = 'idle'; liveWalk.msg = 'Your walk is outside the Mumbai region, so it could not be used.'; liveWalk.tone = 'warn';
    renderLiveWalk(); return;
  }
  if (result && result.roadName && !String(currentSession.roadName || '').trim()) {
    currentSession.roadName = result.roadName;
    const ri = byId('input-road-name'); if (ri) ri.value = result.roadName;
  }
  const len = computePathLengthMeters(getCurrentPathPoints()) || Math.round(liveLen(pts));
  const allMatched = result && result.matched === result.parts && result.parts > 0;
  const someMatched = result && result.matched > 0 && !allMatched;
  liveWalk.state = 'done';
  liveWalk.tone = liveWalk.capped || !result || !result.matched ? 'warn' : 'ok';
  liveWalk.msg = [
    liveWalk.capped ? 'You reached 1 km, the most one rating can cover, so the walk stopped there.' : '',
    liveWalk.capped ? 'Longer roads change along the way, and one score would hide their bad parts. Rate the rest as a new stretch.' : '',
    allMatched ? `Route drawn from your walk (${len} m), matched to the road.`
      : someMatched ? `Route drawn from your walk (${len} m), matched to the road where GPS was clear and following your GPS line elsewhere.`
      : `Route drawn from your walk (${len} m), following your GPS line (we could not match it to a road).`,
    'Check it on the map; switch to Tap the map to adjust it.'
  ];
  liveWalk.pts = [];
  try { localStorage.removeItem(LIVE_KEY); } catch (_) {}
  liveDraw();
  renderLiveWalk();
}

// Turn a GPS trace into a route on the road centre line, as the other route tools do: route
// between points about every 200 m of the walk and keep each piece only if it follows the walk.
// Clean a GPS trace: drop spikes, smooth with more weight on accurate readings, then simplify.
function liveDropSpikes(pts) {
  let cur = pts.slice();
  for (let pass = 0; pass < 3; pass++) {
    const keep = [cur[0]];
    for (let i = 1; i < cur.length - 1; i++) {
      const prev = keep[keep.length - 1], p = cur[i], next = cur[i + 1];
      const a = liveDist(prev, p), b = liveDist(p, next), c = liveDist(prev, next);
      // A reading that juts out and comes straight back is noise, not a turn
      if (a + b > c * 1.8 + 8 && Math.min(a, b) < 35) continue;
      keep.push(p);
    }
    keep.push(cur[cur.length - 1]);
    if (keep.length === cur.length) break;
    cur = keep;
  }
  return cur;
}
function liveSmooth(pts) {
  if (pts.length < 3) return pts.map(p => ({ lat: p.lat, lng: p.lng, acc: p.acc }));
  const K = [1, 2, 4, 2, 1];
  return pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return { lat: p.lat, lng: p.lng, acc: p.acc };
    let wl = 0, sl = 0, sg = 0;
    for (let k = -2; k <= 2; k++) {
      const q = pts[i + k];
      if (!q) continue;
      const w = K[k + 2] / Math.pow(Math.max(Number(q.acc) || 15, 5), 2);
      wl += w; sl += q.lat * w; sg += q.lng * w;
    }
    return { lat: sl / wl, lng: sg / wl, acc: p.acc };
  });
}
function liveSimplify(pts, tol = 4) {
  if (pts.length < 3) return pts;
  const keep = new Array(pts.length).fill(false); keep[0] = keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let best = -1, bi = -1;
    for (let k = i + 1; k < j; k++) { const d = liveDistToLine(pts[k], [pts[i], pts[j]]); if (d > best) { best = d; bi = k; } }
    if (best > tol) { keep[bi] = true; stack.push([i, bi], [bi, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}
function cleanWalkTrace(raw) {
  const pts = raw.map(p => ({ lat: p.lat, lng: p.lng, acc: p.acc }));
  if (pts.length < 3) return pts;
  return liveSimplify(liveSmooth(liveSmooth(liveDropSpikes(pts))), 4);
}

// Snap the whole walk onto the road network: Ola's snap-to-road, else OSRM's map matching.
function liveDownsample(pts, max) {
  if (pts.length <= max) return pts;
  const out = []; for (let i = 0; i < max; i++) out.push(pts[Math.round(i * (pts.length - 1) / (max - 1))]);
  return out;
}
async function olaSnapToRoad(pts) {
  const sample = liveDownsample(pts, 100);
  const url = `https://api.olamaps.io/routing/v1/snapToRoad?points=${encodeURIComponent(sample.map(p => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|'))}&enhancePath=true&api_key=${encodeURIComponent(OLA_MAPS_API_KEY)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const list = data.snapped_points || data.snappedPoints || [];
  const line = list.map(x => x.location || x).map(l => ({ lat: Number(l.lat ?? l.latitude), lng: Number(l.lng ?? l.longitude) })).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  return line.length >= 2 ? line : null;
}
async function osrmMatch(pts) {
  const sample = liveDownsample(pts, 90);
  const coords = sample.map(p => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const radiuses = sample.map(p => Math.round(Math.min(50, Math.max(15, (Number(p.acc) || 20) * 1.5)))).join(';');
  const res = await fetch(`${OSRM_ROUTE_URL.replace('/route/v1', '/match/v1')}/driving/${coords}?overview=full&geometries=geojson&tidy=true&gaps=ignore&radiuses=${radiuses}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const line = [];
  (data.matchings || []).forEach(m => (m.geometry?.coordinates || []).forEach(([lng, lat]) => line.push({ lat, lng })));
  return line.length >= 2 ? line : null;
}
async function snapWalkToRoads(pts) {
  const follows = line => line && pts.every(q => liveDistToLine(q, line) <= 35);
  const tries = [];
  if (useOlaMaps() && !olaSearchBroken) tries.push(olaSnapToRoad);
  tries.push(osrmMatch);
  for (const fn of tries) {
    try {
      const line = await withTimeout(fn(pts), 15000);
      if (follows(line)) return line;
    } catch (err) {
      if (fn === olaSnapToRoad && /HTTP 40[13]/.test(String(err && err.message))) { try { markOlaRefused(err); } catch (_) {} }
    }
  }
  return null;
}
// The part of a snapped line between the points nearest a and b
function liveSliceBetween(line, a, b) {
  const nearest = q => { let bi = 0, bd = Infinity; line.forEach((p, i) => { const d = liveDist(p, q); if (d < bd) { bd = d; bi = i; } }); return bi; };
  const i = nearest(a), j = nearest(b);
  if (i === j) return null;
  const part = i < j ? line.slice(i, j + 1) : line.slice(j, i + 1).reverse();
  return part.length >= 2 ? part : null;
}
function liveDistToLine(q, line) {
  const kx = Math.cos(q.lat * Math.PI / 180) * 111320, ky = 110540;
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1].lng - q.lng) * kx, ay = (line[i - 1].lat - q.lat) * ky;
    const bx = (line[i].lng - q.lng) * kx, by = (line[i].lat - q.lat) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
function withTimeout(promise, ms) { return Promise.race([promise, new Promise(res => setTimeout(() => res(null), ms))]); }
async function matchWalkToRoad(raw) {
  const pts = cleanWalkTrace(raw);
  const snapped = await snapWalkToRoads(pts);
  const anchors = [0];
  let run = 0;
  for (let i = 1; i < pts.length; i++) { run += liveDist(pts[i - 1], pts[i]); if (run >= 200) { anchors.push(i); run = 0; } }
  const lastI = pts.length - 1;
  if (anchors[anchors.length - 1] !== lastI) {
    if (anchors.length > 1 && liveDist(pts[anchors[anchors.length - 1]], pts[lastI]) < 40) anchors[anchors.length - 1] = lastI; else anchors.push(lastI);
  }
  let useOla = useOlaMaps() && !olaSearchBroken;
  const osrm = (a, b, mode) => mode === 'walking' ? null : osrmRoute(a, b, 'driving');
  routeDebug = [];
  const out = []; let matched = 0, roadName = '';
  for (let k = 1; k < anchors.length; k++) {
    const segRaw = pts.slice(anchors[k - 1], anchors[k] + 1);
    const a = segRaw[0], b = segRaw[segRaw.length - 1];
    let seg = null;
    // Ola first when set up, then OSRM; a piece is kept only if it follows the walk
    for (const which of useOla ? ['ola', 'osrm'] : ['osrm']) {
      try {
        const r = await withTimeout(centreLineRoute(a, b, which === 'ola' ? olaRoute : osrm), 12000);
        if (r && r.pts && r.pts.length >= 2) {
          const segLen = liveLen(segRaw), rLen = liveLen(r.pts);
          const follows = rLen <= segLen * 1.6 + 30 && segRaw.every(q => liveDistToLine(q, r.pts) <= 40);
          if (follows) { seg = r.pts; roadName = roadName || r.roadName || ''; break; }
        }
      } catch (err) {
        if (which === 'ola' && /HTTP 40[13]/.test(String(err && err.message))) { try { markOlaRefused(err); } catch (_) {} useOla = false; }
      }
    }
    // Centre line didn't follow: use the road the walk was snapped to, else the cleaned GPS line
    if (!seg && snapped) { const part = liveSliceBetween(snapped, a, b); if (part) seg = part; }
    if (seg) matched++; else seg = liveSimplify(segRaw, 8);  // no road found: keep the cleaned GPS line, straightened a little more
    out.push(...(out.length ? seg.slice(1) : seg));
  }
  let clean = out;
  try { clean = simplifyRouteToLimit(removeZigzags(trimEndSpurs(out))); } catch (_) {}
  return { pts: clean, matched, parts: anchors.length - 1, roadName };
}

function liveDraw() {
  const map = leafletMapInstance;
  if (!map || typeof window.L === 'undefined') return;
  if (!liveLayers) liveLayers = { line: null, dot: null, ring: null };
  const L = window.L;
  const pts = (liveWalk && liveWalk.pts) || [];
  if (pts.length >= 2) {
    const ll = (pts.length >= 3 ? liveSmooth(liveDropSpikes(pts)) : pts).map(p => [p.lat, p.lng]);
    if (!liveLayers.line) liveLayers.line = L.polyline(ll, { color: '#2563EB', weight: 5, opacity: 0.85, dashArray: '2 8', lineCap: 'round', interactive: false }).addTo(map);
    else liveLayers.line.setLatLngs(ll);
  } else if (liveLayers.line) { map.removeLayer(liveLayers.line); liveLayers.line = null; }
  const fix = liveWalk && ['waiting', 'tracking', 'paused'].includes(liveWalk.state) ? liveWalk.lastFix : null;
  if (fix) {
    const at = [fix.lat, fix.lng];
    if (!liveLayers.ring) liveLayers.ring = L.circle(at, { radius: liveWalk.lastAcc || 20, color: '#2563EB', weight: 1, fillColor: '#3B82F6', fillOpacity: 0.12, interactive: false }).addTo(map);
    else { liveLayers.ring.setLatLng(at); liveLayers.ring.setRadius(liveWalk.lastAcc || 20); }
    if (!liveLayers.dot) liveLayers.dot = L.circleMarker(at, { radius: 7, color: '#fff', weight: 3, fillColor: '#2563EB', fillOpacity: 1, interactive: false }).addTo(map);
    else liveLayers.dot.setLatLng(at);
    try {
      if (!map._sowLiveCentred) { map.setView(at, Math.max(map.getZoom(), 17)); map._sowLiveCentred = true; }
      else if (!map.getBounds().pad(-0.2).contains(at)) map.panTo(at);
    } catch (_) {}
  } else {
    if (liveLayers.dot) { map.removeLayer(liveLayers.dot); liveLayers.dot = null; }
    if (liveLayers.ring) { map.removeLayer(liveLayers.ring); liveLayers.ring = null; }
    map._sowLiveCentred = false;
  }
}

function liveAccChip() {
  const acc = liveWalk && liveWalk.lastAcc;
  if (!acc) return '<span class="text-audit-muted">—</span>';
  const cls = acc <= 15 ? 'text-emerald-700' : acc <= LIVE_MAX_ACC_M ? 'text-amber-700' : 'text-rose-700';
  return `<span class="${cls}">±${acc} m</span>`;
}
function renderLiveStats() {
  const d = byId('live-dist'), a = byId('live-acc');
  if (d && liveWalk) d.textContent = `${Math.round(liveLen(liveWalk.pts))} m`;
  if (a) a.innerHTML = liveAccChip();
  const weak = byId('live-weak');
  if (weak && liveWalk) weak.classList.toggle('hidden', !(liveWalk.state === 'tracking' && liveWalk.lastAcc > LIVE_MAX_ACC_M));
}
function renderLiveWalk() {
  const el = byId('live-route');
  if (!el) return;
  if (!liveWalk) liveWalk = { state: 'idle', pts: [], msg: '', tone: 'info' };
  const w = liveWalk;
  const msgParts = [].concat(w.msg || []).filter(Boolean);
  const note = msgParts.length ? `<p class="text-[11px] font-semibold rounded-lg px-2.5 py-1.5 ${w.tone === 'warn' ? 'bg-rose-50 text-rose-900 border border-rose-200' : w.tone === 'ok' ? 'bg-emerald-50 text-emerald-900 border border-emerald-200' : 'bg-audit-accentSoft text-audit-ink border border-audit-accent/60'}">${msgParts.map(m => `<span>${escapeHtml(m)}</span>`).join(' ')}</p>` : '';
  const btn = (label, onclick, kind = 'ghost') => `<button type="button" onclick="${onclick}" class="px-4 py-2.5 rounded-xl text-sm font-extrabold transition ${kind === 'main' ? 'bg-audit-accent text-audit-ink hover:brightness-95' : kind === 'dark' ? 'bg-audit-ink text-audit-accent hover:bg-gray-800' : 'bg-white text-audit-ink border border-gray-300 hover:border-audit-ink'}">${label}</button>`;
  if (w.state === 'idle' || w.state === 'done') {
    const saved = w.state === 'idle' ? liveSaved() : null;
    const lg = (window.sowI18n && window.sowI18n.lang) || 'en';
    const savedTime = saved ? new Date(saved.startedAt).toLocaleTimeString(lg === 'en' ? 'en-IN' : `${lg}-IN-u-nu-latn`, { hour: 'numeric', minute: '2-digit' }) : '';
    el.innerHTML = `<div class="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2.5">
      ${w.state === 'done' ? note : `
      <p class="text-xs text-audit-slate">Walk the stretch with this screen open and your route is drawn from your phone's GPS. Tap Start where the stretch begins and Stop where it ends.</p>
      <ul class="text-[11px] text-audit-muted space-y-1 list-disc pl-4">
        <li>Keep this screen on and the site open: phones stop GPS when the screen is off.</li>
        <li>Your location is only used to draw this line. Nothing else about where you are is saved.</li>
        <li>Up to 1 km per rating: longer roads change along the way, and one score would hide their bad parts.</li>
      </ul>
      ${note}
      ${saved ? `<div class="rounded-lg border border-audit-accent/60 bg-audit-accentSoft px-3 py-2 text-xs text-audit-ink space-y-2">
          <div>You have an unfinished walk (${Math.round(liveLen(saved.pts))} m), started at <span data-no-i18n>${escapeHtml(savedTime)}</span>.</div>
          <div class="flex flex-wrap gap-2">${btn('Continue walking', 'startLiveWalk(true)', 'dark')}${btn('Use it as the route', "liveWalk = { state: 'tracking', pts: liveSaved().pts, startedAt: liveSaved().startedAt }; stopLiveWalk()")}${btn('Discard', 'cancelLiveWalk()')}</div>
        </div>` : ''}`}
      <div class="flex flex-wrap gap-2">${btn(w.state === 'done' ? 'Walk again' : 'Start walking', 'startLiveWalk()', 'main')}</div>
    </div>`;
    return;
  }
  if (w.state === 'matching') {
    el.innerHTML = `<div class="rounded-xl border border-gray-200 bg-gray-50 p-3 flex items-center gap-3 text-xs font-bold text-audit-ink">
      <span class="w-4 h-4 rounded-full border-2 border-audit-ink border-t-transparent animate-spin" aria-hidden="true"></span>Matching your walk to the road…</div>`;
    return;
  }
  const waiting = w.state === 'waiting', paused = w.state === 'paused';
  el.innerHTML = `<div class="rounded-xl border-2 ${paused ? 'border-amber-300 bg-amber-50/50' : 'border-blue-300 bg-blue-50/40'} p-3 space-y-3">
    <div class="flex items-center gap-2 text-xs font-extrabold ${paused ? 'text-amber-800' : 'text-blue-800'}">
      <span class="relative flex w-2.5 h-2.5">${paused ? '' : '<span class="absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75 animate-ping"></span>'}<span class="relative inline-flex rounded-full w-2.5 h-2.5 ${paused ? 'bg-amber-500' : 'bg-blue-600'}"></span></span>
      ${waiting ? 'Getting a GPS fix…' : paused ? 'Paused' : 'Recording your walk'}
    </div>
    <div class="grid grid-cols-3 gap-2 text-center">
      <div class="rounded-lg bg-white border border-gray-200 py-2"><div id="live-dist" class="text-lg font-extrabold text-audit-ink tabular-nums">${Math.round(liveLen(w.pts))} m</div><div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">Walked</div></div>
      <div class="rounded-lg bg-white border border-gray-200 py-2"><div id="live-time" class="text-lg font-extrabold text-audit-ink tabular-nums">${liveClock()}</div><div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">Time</div></div>
      <div class="rounded-lg bg-white border border-gray-200 py-2"><div id="live-acc" class="text-lg font-extrabold tabular-nums">${liveAccChip()}</div><div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">GPS</div></div>
    </div>
    ${waiting ? `<p class="text-[11px] text-audit-slate">Recording starts once GPS is accurate to about ${LIVE_GOOD_FIX_M} m. Open sky helps.</p>` : ''}
    <p id="live-weak" class="${w.state === 'tracking' && w.lastAcc > LIVE_MAX_ACC_M ? '' : 'hidden'} text-[11px] font-semibold text-amber-800">Weak GPS here, so these readings are skipped. Keep walking.</p>
    ${note}
    <div class="flex flex-wrap gap-2">
      ${waiting ? '' : btn('Stop and use this route', 'stopLiveWalk()', 'dark')}
      ${waiting ? '' : btn(paused ? 'Resume recording' : 'Pause recording', 'pauseLiveWalk()')}
      ${btn('Cancel', 'cancelLiveWalk()')}
    </div>
  </div>`;
}

// ---------- Junction: place the pin at the phone's location ----------
let jnLocating = false;
function locateForJunction() {
  if (!junctionSession || jnLocating) return;
  const label = byId('jn-locate-label'), note = byId('jn-where-note');
  const say = (...parts) => { if (note) note.innerHTML = parts.filter(Boolean).map(t => `<span>${escapeHtml(t)}</span>`).join(' '); };
  if (!liveSupported()) { say("This browser can't use GPS. Tap the junction on the map or search for it."); return; }
  jnLocating = true;
  if (label) label.textContent = 'Finding you…';
  let best = null, watchId = null, done = false;
  const finish = (why) => {
    if (done) return; done = true; jnLocating = false;
    if (watchId != null) try { navigator.geolocation.clearWatch(watchId); } catch (_) {}
    if (label) label.textContent = "I'm at the junction: use my location";
    if (why === 'denied') { say('Location is blocked for this site. Allow location in your browser settings, or tap the junction on the map.'); return; }
    if (!best) { say("Couldn't get your location. Tap the junction on the map or search for it."); return; }
    if (!isPointWithinMMR(best)) { say('You seem to be outside the Mumbai region. Tap the junction on the map instead.'); return; }
    placeJunctionPin({ lat: best.lat, lng: best.lng });
    try { if (jnMap) jnMap.setView([junctionSession.point.lat, junctionSession.point.lng], 18); } catch (_) {}
    const snapped = junctionSession.junctionId ? 'It matched a junction that is already rated.' : '';
    setTimeout(() => say(`Placed at your location (±${best.acc} m).`, snapped, "Drag the pin if it isn't the centre of the junction."), 0);
  };
  watchId = navigator.geolocation.watchPosition(pos => {
    const c = pos.coords; const acc = Math.round(Number(c.accuracy) || 999);
    if (!best || acc < best.acc) best = { lat: Number(c.latitude.toFixed(6)), lng: Number(c.longitude.toFixed(6)), acc };
    say(`Finding you… GPS accurate to ±${acc} m so far.`);
    if (acc <= 15) finish('good');
  }, err => { if (err && err.code === 1) finish('denied'); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  setTimeout(() => finish('timeout'), 20000);
}

// ---------- Keeping abusive words out of typed text ----------
// Checked as you type (a note under the box) and again before anything is saved. Short words
// must match a whole word, so place names such as Shitladevi or Gandhi are not caught; longer,
// unmistakable words also match as the start of a word (chutiye, madarchodo) and when spelt
// with dots or spaces between the letters (f.u.c.k).
// The word lists live in profanity-words.json, so they can be edited without touching this code.
// Loaded when the page opens (checking for a newer copy each time) and kept in this browser, so the
// check still works if a later load fails.
let PROFANITY_EXACT = [], PROFANITY_PREFIX = [];
const PROFANITY_CACHE_KEY = 'sow_profanity_words_v1';
function setProfanityWords(data) {
  if (!data || !Array.isArray(data.exact) || !Array.isArray(data.prefix)) return false;
  const clean = list => [...new Set(list.map(w => String(w || '').trim().toLowerCase().normalize('NFC')).filter(Boolean))];
  PROFANITY_EXACT = clean(data.exact);
  PROFANITY_PREFIX = clean(data.prefix);
  return true;
}
try { setProfanityWords(JSON.parse(localStorage.getItem(PROFANITY_CACHE_KEY) || 'null')); } catch (_) {}
(async function loadProfanityWords(attempt = 1) {
  try {
    const res = await fetch('profanity-words.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (setProfanityWords(data)) { try { localStorage.setItem(PROFANITY_CACHE_KEY, JSON.stringify({ exact: data.exact, prefix: data.prefix })); } catch (_) {} }
  } catch (_) {
    if (attempt < 3) setTimeout(() => loadProfanityWords(attempt + 1), 4000 * attempt);
  }
})();
function profanityNormalize(t) {
  return String(t || '').toLowerCase().normalize('NFC')
    .replace(/[0@4]/g, m => ({ '0': 'o', '@': 'a', '4': 'a' })[m]).replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[5$]/g, 's').replace(/7/g, 't')
    .replace(/([a-z])\1{2,}/g, '$1$1');  // fuuuuck → fuuck
}
function findProfanity(text) {
  const norm = profanityNormalize(text);
  if (!norm.trim()) return null;
  const tokens = norm.split(/[^\p{L}\p{M}]+/u).filter(Boolean);
  const squash = tok => tok.replace(/(.)\1+/g, '$1');
  for (const tok of tokens) {
    const t1 = squash(tok);
    if (PROFANITY_EXACT.includes(tok) || PROFANITY_EXACT.includes(t1)) return tok;
    if (PROFANITY_PREFIX.some(w => tok.startsWith(w) || t1.startsWith(squash(w)))) return tok;
  }
  // Letters spelt out with dots, dashes or spaces between them: f.u.c.k, b h e n c h o d
  const spelt = norm.match(/(?:\p{L}[\s.\-_*]+){3,}\p{L}/gu) || [];
  for (const run of spelt) {
    const joined = run.replace(/[\s.\-_*]+/g, '');
    if (PROFANITY_PREFIX.some(w => joined.includes(w)) || PROFANITY_EXACT.filter(w => w.length >= 4).some(w => joined === w)) return joined;
  }
  return null;
}
// First typed text in a record that has abusive words, as [field, word]
function profanityInRecord(obj, depth = 0, path = '') {
  if (obj == null || depth > 4) return null;
  if (typeof obj === 'string') { const w = findProfanity(obj); return w ? [path, w] : null; }
  if (Array.isArray(obj)) { for (const v of obj) { const r = profanityInRecord(v, depth + 1, path); if (r) return r; } return null; }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (/^(id|submissionId|userId|createdAt|updatedAt|auditDate|pathCoords|startCoord|stopCoord|point|parts|subScores)$/.test(k)) continue;
      const r = profanityInRecord(v, depth + 1, path ? `${path}.${k}` : k);
      if (r) return r;
    }
  }
  return null;
}
const PROFANITY_MSG = 'Please remove offensive language before saving. Ratings are public, so names and notes need to stay respectful.';
// As people type: a short note under any text box that has an abusive word
document.addEventListener('input', e => {
  const el = e.target;
  if (!el || !el.matches || !el.matches('input[type="text"], input[type="search"], input:not([type]), textarea')) return;
  const bad = findProfanity(el.value);
  let note = el.nextElementSibling && el.nextElementSibling.classList && el.nextElementSibling.classList.contains('profanity-note') ? el.nextElementSibling : null;
  if (bad) {
    el.setAttribute('aria-invalid', 'true');
    el.classList.add('ring-2', 'ring-rose-400');
    if (!note) {
      note = document.createElement('p');
      note.className = 'profanity-note text-[11px] font-semibold text-rose-700 mt-1';
      note.setAttribute('role', 'alert');
      note.textContent = 'Please remove offensive language.';
      el.insertAdjacentElement('afterend', note);
    }
  } else {
    if (el.getAttribute('aria-invalid') === 'true') el.removeAttribute('aria-invalid');
    el.classList.remove('ring-2', 'ring-rose-400');
    if (note) note.remove();
  }
}, true);

function mmrViewbox() {
  const lats = MMR_POLYGON.map(p => p[0]), lngs = MMR_POLYGON.map(p => p[1]);
  return [Math.min(...lngs), Math.max(...lats), Math.max(...lngs), Math.min(...lats)].map(n => n.toFixed(4)).join(',');
}

function setAddrStatus(msg, tone = 'info') {
  const el = byId('addr-route-status');
  if (!el) return;
  if (!msg) { el.classList.add('hidden'); return; }
  el.textContent = msg;
  el.className = 'text-[11px] font-semibold rounded-lg px-2.5 py-1.5 ' + (tone === 'warn'
    ? 'bg-rose-50 text-rose-900 border border-rose-200'
    : (tone === 'ok' ? 'bg-emerald-50 text-emerald-900 border border-emerald-200' : 'bg-audit-accentSoft text-audit-ink border border-audit-accent/60'));
}

function shortPlaceName(r) {
  const parts = String(r.display_name || '').split(',').map(x => x.trim()).filter(Boolean);
  return parts.slice(0, 3).join(', ');
}

const MUMBAI_CENTRE = { lat: 19.076, lng: 72.8777 };
const useOlaMaps = () => typeof OLA_MAPS_API_KEY === 'string' && OLA_MAPS_API_KEY.trim().length > 0;
let addrTypeTimers = {};
let addrQuerySeq = { start: 0, stop: 0 };

// Ola: results as you type (short pause first so we don't call on every letter)
function onRouteAddressInput(which) {
  if (!useOlaMaps()) return;
  clearTimeout(addrTypeTimers[which]);
  addrTypeTimers[which] = setTimeout(() => searchRouteAddress(which, { typing: true }), 350);
}

// Read Ola's autocomplete answer; it can come in slightly different shapes
function parseOlaPredictions(data) {
  const list = Array.isArray(data?.predictions) ? data.predictions : (Array.isArray(data?.results) ? data.results : []);
  return list.map(p => {
    const loc = p?.geometry?.location || p?.location || {};
    const lat = Number(loc.lat ?? loc.latitude), lng = Number(loc.lng ?? loc.lon ?? loc.longitude);
    const main = p?.structured_formatting?.main_text || p?.name || '';
    const secondary = p?.structured_formatting?.secondary_text || '';
    const name = main ? [main, secondary.split(',').slice(0, 2).join(',').trim()].filter(Boolean).join(', ') : String(p?.description || p?.formatted_address || '').split(',').slice(0, 3).join(',');
    return { lat, lng, name: name.trim(), placeId: p?.place_id || p?.reference || null };
  });
}

async function olaPlaceLocation(placeId) {
  const res = await fetch(`https://api.olamaps.io/places/v1/details?place_id=${encodeURIComponent(placeId)}&api_key=${encodeURIComponent(OLA_MAPS_API_KEY)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const d = await res.json();
  const loc = d?.result?.geometry?.location || {};
  return { lat: Number(loc.lat), lng: Number(loc.lng) };
}

let olaSearchBroken = false;  // Ola refused (e.g. "Domain is not allowed"): use OpenStreetMap for the rest of the visit
function markOlaRefused(err) {
  olaSearchBroken = true;
  try { console.warn('Ola Maps failed, using OpenStreetMap instead:', err && err.message); } catch (_) {}
  const credit = byId('addr-credit');
  if (credit) credit.textContent = 'A landmark, building or junction works best. Search by OpenStreetMap, routes by OSRM.';
}

async function searchRouteAddress(which, opts = {}) {
  if (useOlaMaps() && !olaSearchBroken) return searchRouteAddressOla(which, opts);
  if (opts.typing) return;  // OpenStreetMap search only runs when Search is pressed
  if (!canEditRoute()) return;
  const input = byId(`addr-${which}-input`);
  const box = byId(`addr-${which}-results`);
  const q = String(input?.value || '').trim();
  if (!box) return;
  if (q.length < 3) { box.innerHTML = '<p class="text-[11px] text-audit-muted">Type at least 3 letters.</p>'; return; }
  // Nominatim asks for at most one request a second
  const wait = 1100 - (Date.now() - addrLastSearchAt);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  addrLastSearchAt = Date.now();
  box.innerHTML = '<p class="text-[11px] text-audit-muted">Searching…</p>';
  try {
    const url = `${NOMINATIM_URL}?format=jsonv2&limit=5&countrycodes=in&bounded=1&viewbox=${mmrViewbox()}&accept-language=en&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = (await res.json()).map(r => ({ lat: Number(r.lat), lng: Number(r.lon), name: shortPlaceName(r) }))
      .filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lng) && isPointWithinMMR(r));
    addrResults[which] = rows;
    if (!rows.length) { box.innerHTML = '<p class="text-[11px] text-audit-muted">Nothing found in the Mumbai region. Try a nearby landmark or add the area name.</p>'; return; }
    box.innerHTML = rows.map((r, i) => `<button type="button" onclick="pickRouteAddress('${which}', ${i})"
        class="w-full text-left rounded-lg px-2.5 py-2 text-xs text-audit-ink bg-gray-50 hover:bg-audit-accentSoft">${escapeHtml(r.name)}</button>`).join('');
  } catch (err) {
    box.innerHTML = '<p class="text-[11px] text-rose-800">Address search isn\'t working right now. Please tap the map instead.</p>';
  }
}

async function searchRouteAddressOla(which, opts = {}) {
  if (!canEditRoute()) return;
  const input = byId(`addr-${which}-input`);
  const box = byId(`addr-${which}-results`);
  const q = String(input?.value || '').trim();
  if (!box) return;
  if (q.length < 3) { box.innerHTML = opts.typing ? '' : '<p class="text-[11px] text-audit-muted">Type at least 3 letters.</p>'; return; }
  const seq = ++addrQuerySeq[which];
  if (!opts.typing) box.innerHTML = '<p class="text-[11px] text-audit-muted">Searching…</p>';
  try {
    const url = `https://api.olamaps.io/places/v1/autocomplete?input=${encodeURIComponent(q)}&location=${MUMBAI_CENTRE.lat},${MUMBAI_CENTRE.lng}&radius=60000&api_key=${encodeURIComponent(OLA_MAPS_API_KEY)}`;
    const res = await fetch(url);
    if (!res.ok) {
      let msg = '';
      try { msg = (await res.json())?.message || ''; } catch (_) {}
      throw new Error(`HTTP ${res.status}${msg ? ': ' + msg : ''}`);
    }
    const rows = parseOlaPredictions(await res.json());
    if (seq !== addrQuerySeq[which]) return;  // a newer search has started
    // keep places inside the region; ones without a position are looked up when picked
    addrResults[which] = rows.filter(r => r.placeId || (Number.isFinite(r.lat) && isPointWithinMMR(r)))
      .filter(r => !Number.isFinite(r.lat) || isPointWithinMMR(r)).slice(0, 6);
    if (!addrResults[which].length) { box.innerHTML = '<p class="text-[11px] text-audit-muted">Nothing found in the Mumbai region. Try a nearby landmark or add the area name.</p>'; return; }
    box.innerHTML = addrResults[which].map((r, i) => `<button type="button" onclick="pickRouteAddress('${which}', ${i})"
        class="w-full text-left rounded-lg px-2.5 py-2 text-xs text-audit-ink bg-gray-50 hover:bg-audit-accentSoft">${escapeHtml(r.name)}</button>`).join('');
  } catch (err) {
    if (seq !== addrQuerySeq[which]) return;
    // Fall back to OpenStreetMap so people still get results
    markOlaRefused(err);
    return searchRouteAddress(which, {});
  }
}

async function pickRouteAddress(which, i) {
  const r = addrResults[which]?.[i];
  if (!r) return;
  if (!Number.isFinite(r.lat) && r.placeId && useOlaMaps()) {
    try { Object.assign(r, await olaPlaceLocation(r.placeId)); } catch (_) {}
    if (!Number.isFinite(r.lat) || !isPointWithinMMR(r)) { setAddrStatus("Couldn't find that place on the map. Try another result.", 'warn'); return; }
  }
  addrPicks[which] = r;
  const input = byId(`addr-${which}-input`);
  if (input) input.value = r.name;
  const box = byId(`addr-${which}-results`);
  if (box) box.innerHTML = '';
  const dot = byId(`addr-${which}-dot`);
  if (dot) dot.style.background = dot.style.borderColor;
  if (addrPicks.start && addrPicks.stop) buildRouteFromAddresses();
  else {
    setAddrStatus(which === 'start' ? 'Now search where you stopped, or tap it on the map.' : 'Now search where you started, or tap it on the map.');
    syncAuditMapOverlays(false);
    try { leafletMapInstance?.setView([r.lat, r.lng], Math.max(leafletMapInstance.getZoom(), 15)); } catch (_) {}
  }
}

// Keep the shape of the road while staying under the waypoint limit
function simplifyRouteToLimit(pts, limit = MAX_WAYPOINTS) {
  if (pts.length <= limit) return pts;
  const xy = pts.map(toXY);
  const dp = (tol) => {
    const keep = new Array(pts.length).fill(false);
    keep[0] = keep[pts.length - 1] = true;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let best = -1, bestD = tol;
      for (let k = a + 1; k < b; k++) { const d = distToLineXY(xy[k], [xy[a], xy[b]]); if (d > bestD) { bestD = d; best = k; } }
      if (best > 0) { keep[best] = true; stack.push([a, best], [best, b]); }
    }
    return pts.filter((_, k) => keep[k]);
  };
  let tol = 2, out = dp(tol);
  while (out.length > limit && tol < 500) { tol *= 1.5; out = dp(tol); }
  return out.slice(0, limit);
}

let lastRouteCut = false;
function applyAddressRoute(pts) {
  let clean = pts.map(sanitizeCoordPoint).filter(p => p && isPointWithinMMR(p));
  if (clean.length < 2) return false;
  const capped = capRouteLength(clean);
  lastRouteCut = capped.cut;
  if (capped.cut) {
    clean = capped.pts;
    const end = clean[clean.length - 1];
    if (addrPicks && addrPicks.stop) { addrPicks.stop = { ...end, name: 'Pin on the map' }; setPinInput('stop', 'Pin on the map'); }
  }
  markAuditFormDirty();
  waypointPlacementPaused = false;
  currentSession.pathCoords = clean;
  currentSession.startCoord = clean[0];
  currentSession.stopCoord = clean[clean.length - 1];
  syncAuditMapOverlays(true);
  return true;
}

async function buildRouteFromAddresses() {
  const s = addrPicks.start, e = addrPicks.stop;
  if (!s || !e || !currentSession) return;
  const hadLine = getCurrentPathPoints().length > 0;
  setAddrStatus('Finding the road between them…');
  routeDebug = [];
  let pts = null, roadName = '';
  if (useOlaMaps() && !olaSearchBroken) {
    try {
      const r = await centreLineRoute(s, e, olaRoute);
      if (r) { pts = simplifyRouteToLimit(removeZigzags(trimEndSpurs(r.pts))); roadName = r.roadName; }
    } catch (err) { pts = null; if (/HTTP 40[13]/.test(String(err && err.message))) markOlaRefused(err); }
  }
  if (!pts) try {
    // OSRM's demo server only has car routing, which already follows the centre line
    const r = await centreLineRoute(s, e, (a, b, mode) => mode === 'walking' ? null : osrmRoute(a, b, 'driving'));
    if (r) { pts = simplifyRouteToLimit(removeZigzags(trimEndSpurs(r.pts))); roadName = r.roadName; }
  } catch (_) { pts = null; }

  if (pts && applyAddressRoute(pts)) {
    const len = computePathLengthMeters(getCurrentPathPoints()) || 0;
    if (roadName && !String(currentSession.roadName || '').trim()) {
      currentSession.roadName = roadName;
      const ri = byId('input-road-name'); if (ri) ri.value = roadName;
    }
    if (lastRouteCut) setAddrStatus(`Route drawn up to 1 km, the most one rating can cover, so B was moved to where it stops. Longer roads change along the way, and one score would hide their bad parts. Rate the rest of the road as a new stretch.`, 'warn');
    // A drawn route speaks for itself (the line, its length and the instruction above); only debug output is shown here
    else setAddrStatus(ROUTE_DEBUG ? `[debug: ${useOlaMaps() && !olaSearchBroken ? 'Ola' : 'OSRM'} · ${routeDebug.join(' · ')}]` : '');
  } else if (applyAddressRoute([s, e])) {
    setAddrStatus("Couldn't find a road route, so we drew a straight line. Use Trace by hand under the map to follow the road you walked.", 'warn');
  } else {
    setAddrStatus('Those places are outside the Mumbai region. Please try again.', 'warn');
  }
}

// Google-style encoded polyline → points
function decodePolyline(str, precision = 5) {
  const factor = Math.pow(10, precision);
  const out = []; let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);  // NaN past the end stops it
      const d = (result & 1) ? ~(result >> 1) : (result >> 1);
      if (which === 0) lat += d; else lng += d;
    }
    out.push({ lat: lat / factor, lng: lng / factor });
  }
  return out;
}

async function olaRoute(s, e, mode = 'driving') {
  const url = `https://api.olamaps.io/routing/v1/directions?origin=${s.lat},${s.lng}&destination=${e.lat},${e.lng}&mode=${mode}&alternatives=false&steps=false&overview=full&api_key=${encodeURIComponent(OLA_MAPS_API_KEY)}`;
  const res = await fetch(url, { method: 'POST' });
  if (!res.ok) { let msg = ''; try { msg = (await res.json())?.message || ''; } catch (_) {} throw new Error(`HTTP ${res.status}${msg ? ': ' + msg : ''}`); }
  const data = await res.json();
  const route = data?.routes?.[0];
  if (!route) return null;
  const enc = typeof route.overview_polyline === 'string' ? route.overview_polyline : route.overview_polyline?.points;
  if (!enc) return null;
  // Use whichever precision lands the line's start near the start the person picked
  const near = pts => pts.length >= 2 && Math.hypot(pts[0].lat - s.lat, pts[0].lng - s.lng) < 0.02;
  let pts = decodePolyline(enc, 5);
  if (!near(pts)) { const p6 = decodePolyline(enc, 6); if (near(p6)) pts = p6; else return null; }
  const roadName = String(route.summary || route.legs?.[0]?.summary || '').split(',')[0].trim();
  return { pts, roadName };
}

async function osrmRoute(s, e, profile = 'driving') {
  const res = await fetch(`${OSRM_ROUTE_URL}/${profile}/${s.lng},${s.lat};${e.lng},${e.lat}?overview=full&geometries=geojson`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const coords = data?.routes?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  return { pts: coords.map(([lng, lat]) => ({ lat, lng })), roadName: String(data.routes[0].legs?.[0]?.summary || '').split(',')[0].trim() };
}

// The line should run down the middle of the road, not along a footpath on one side.
// Driving routes follow the road's centre line, so try those first. One-way streets can
// make A→B loop round the block, so also try B→A (flipped). If both detour (for example a
// pedestrian-only street), use the walking route.
// Divided roads are mapped as two one-way carriageways. If A→B and B→A run side by side (6–50 m apart),
// draw the line halfway between them: the road's median.
let routeDebug = [];  // shown in the status line when the page address has ?routedebug
const ROUTE_DEBUG = (() => { try { return /[?&]routedebug\b/.test(location.search); } catch (_) { return false; } })();

function typicalGap(aPts, bPts) {
  const aXY = densifyRoute(aPts, 10), bXY = densifyRoute(bPts, 10);
  if (aXY.length < 2 || bXY.length < 2) return Infinity;
  const gaps = aXY.map(p => distToLineXY(p, bXY)).sort((x, y) => x - y);
  return gaps[Math.floor(gaps.length / 2)];
}

function medianOfCarriageways(aPts, bPts) {
  const aXY = densifyRoute(aPts, 10), bXY = densifyRoute(bPts, 10);
  if (aXY.length < 3 || bXY.length < 3) return null;
  const gaps = aXY.map(p => distToLineXY(p, bXY));
  const sorted = gaps.slice().sort((x, y) => x - y);
  const typical = sorted[Math.floor(sorted.length / 2)];
  const close = gaps.filter(d => d <= 100).length / gaps.length;
  routeDebug.push(`gap between directions: typical ${typical.toFixed(1)} m, max ${sorted[sorted.length - 1].toFixed(0)} m, ${(close * 100).toFixed(0)}% within 100 m`);
  // Same road (gap of a few metres) or two different roads: leave it alone
  // Carriageways of a divided road sit about 10–40 m apart; a parallel street is usually further
  if (typical < 6 || typical > 50 || close < 0.85) return null;
  // Sideways offset to the other carriageway at each point (zero where they split, e.g. a flyover)
  const off = aXY.map((p, i) => {
    if (gaps[i] > 100) return { x: 0, y: 0 };
    const q = projectToLineXY(p, bXY);
    return { x: q.x - p.x, y: q.y - p.y };
  });
  // Steady it over about ±40 m so a turning pocket or U-turn gap on the other side can't
  // pull the median sideways for a few metres (the zigzags)
  const med = arr => { const a = arr.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  const W = 4;
  const steady = off.map((_, i) => {
    const lo = Math.max(0, i - W), hi = Math.min(off.length - 1, i + W);
    const win = off.slice(lo, hi + 1);
    return { x: med(win.map(o => o.x)), y: med(win.map(o => o.y)) };
  });
  return aXY.map((p, i) => fromXY({ x: p.x + steady[i].x / 2, y: p.y + steady[i].y / 2 }));
}

// Douglas–Peucker in metres
function simplifyByTolerance(pts, tol) {
  if (pts.length < 3) return pts;
  const xy = pts.map(toXY);
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let best = -1, bestD = tol;
    for (let k = a + 1; k < b; k++) { const d = distToLineXY(xy[k], [xy[a], xy[b]]); if (d > bestD) { bestD = d; best = k; } }
    if (best > 0) { keep[best] = true; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, k) => keep[k]);
}

// Clean small zigzags out of a routed line: drop points where it doubles back sharply on short
// legs, then smooth lightly. Proper junction turns (around 90°) are kept; the ends stay put.
function removeZigzags(pts) {
  if (!Array.isArray(pts) || pts.length < 3) return pts;
  let v = simplifyByTolerance(pts, 2);
  const turn = (a, b, c) => {
    const p = toXY(a), q = toXY(b), r = toXY(c);
    const v1 = { x: q.x - p.x, y: q.y - p.y }, v2 = { x: r.x - q.x, y: r.y - q.y };
    const L1 = Math.hypot(v1.x, v1.y), L2 = Math.hypot(v2.x, v2.y);
    if (L1 < 0.5 || L2 < 0.5) return { deg: 180, L1, L2 };
    const cos = Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / (L1 * L2)));
    return { deg: Math.acos(cos) * 180 / Math.PI, L1, L2 };
  };
  let removed = 0, changed = true;
  while (changed && v.length > 2) {
    changed = false;
    for (let i = 1; i < v.length - 1; i++) {
      const t = turn(v[i - 1], v[i], v[i + 1]);
      if (t.deg > 100 && Math.min(t.L1, t.L2) < 40) { v.splice(i, 1); removed++; changed = true; break; }
    }
  }
  // light smoothing over ±10 m on 5 m steps; ends fixed
  const xy = densifyRoute(v, 5);
  if (xy.length >= 5) {
    const sm = xy.map((p, i) => {
      if (i < 2 || i > xy.length - 3) return p;
      let sx = 0, sy = 0; for (let k = -2; k <= 2; k++) { sx += xy[i + k].x; sy += xy[i + k].y; }
      return { x: sx / 5, y: sy / 5 };
    });
    v = simplifyByTolerance(sm.map(fromXY), 1.5);
  }
  if (removed) routeDebug.push(`removed ${removed} zigzag point${removed === 1 ? '' : 's'}`);
  return v;
}

// A pin inside a building or compound makes the route turn off the road at the end to reach it.
// Cut those short spurs: within the last 80 m (and at most 30% of the route), find the sharpest
// turn over 50° and keep only the part before it. Same at the start.
function trimEndSpurs(pts) {
  const xy = densifyRoute(pts, 5);
  const n = xy.length;
  if (n < 12) return pts;
  const total = (n - 1) * 5;
  const window = Math.min(80, total * 0.3);
  const reach = 6;  // compare 30 m before and after each point
  const angleAt = i => {
    const a = xy[Math.max(0, i - reach)], b = xy[i], c = xy[Math.min(n - 1, i + reach)];
    const v1 = { x: b.x - a.x, y: b.y - a.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
    const L1 = Math.hypot(v1.x, v1.y), L2 = Math.hypot(v2.x, v2.y);
    if (L1 < 1 || L2 < 1) return 0;
    const cos = Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / (L1 * L2)));
    return Math.acos(cos) * 180 / Math.PI;
  };
  const steps = Math.floor(window / 5);
  let startCut = 0, endCut = n - 1, best = 50;
  for (let i = n - 2; i >= Math.max(reach, n - 1 - steps); i--) { const a = angleAt(i); if (a > best) { best = a; endCut = i; } }
  best = 50;
  for (let i = 1; i <= Math.min(n - 1 - reach, steps); i++) { const a = angleAt(i); if (a > best) { best = a; startCut = i; } }
  if (endCut - startCut < 10) return pts;  // would leave too little: keep it as it is
  if (startCut === 0 && endCut === n - 1) return pts;
  routeDebug.push(`trimmed ${startCut * 5} m at the start, ${(n - 1 - endCut) * 5} m at the end`);
  return xy.slice(startCut, endCut + 1).map(fromXY);
}

// Move a point sideways by `metres` (positive = left of the direction of travel)
function offsetSideways(p, dir, metres) {
  const q = toXY(p);
  return fromXY({ x: q.x - dir.y * metres, y: q.y + dir.x * metres });
}
function directionNear(xy, fromIdx, toIdx) {
  const a = xy[fromIdx], b = xy[toIdx];
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
}

// pts run A→B. wantForward: find the A→B carriageway (else the B→A one).
async function otherCarriageway(pts, wantForward, getRoute, score, good) {
  const xy = pts.map(toXY);
  if (xy.length < 2) return null;
  // direction over roughly the first and last 40 m
  let i1 = 1; while (i1 < xy.length - 1 && Math.hypot(xy[i1].x - xy[0].x, xy[i1].y - xy[0].y) < 40) i1++;
  let j0 = xy.length - 2; while (j0 > 0 && Math.hypot(xy[xy.length - 1].x - xy[j0].x, xy[xy.length - 1].y - xy[j0].y) < 40) j0--;
  const dirA = directionNear(xy, 0, i1), dirB = directionNear(xy, j0, xy.length - 1);
  const preferred = wantForward ? 1 : -1;  // left of A→B for A→B traffic; right of it for B→A
  for (const side of [preferred, -preferred]) {
    for (const d of [15, 30]) {
      const a2 = offsetSideways(pts[0], dirA, side * d), b2 = offsetSideways(pts[pts.length - 1], dirB, side * d);
      if (!isPointWithinMMR(a2) || !isPointWithinMMR(b2)) continue;
      let r = null;
      try {
        r = wantForward ? await getRoute(a2, b2, 'driving') : await getRoute(b2, a2, 'driving');
      } catch (err) { if (/HTTP 40[13]/.test(String(err && err.message))) throw err; r = null; }
      if (!r) continue;
      if (!wantForward) r = { ...r, pts: r.pts.slice().reverse() };
      if (score(r) <= good && medianOfCarriageways(pts, r.pts)) return r;
    }
  }
  return null;
}

async function centreLineRoute(s, e, getRoute) {
  const straight = Math.max(1, computePathLengthMeters([s, e]) || 1);
  const score = r => r && r.pts.length >= 2 ? (computePathLengthMeters(r.pts) || 0) / straight : Infinity;
  const good = 1.4;
  const tries = [];
  const attempt = async (fn) => { try { const r = await fn(); if (r) tries.push(r); return r; } catch (err) { if (/HTTP 40[13]/.test(String(err && err.message))) throw err; return null; } };
  const fwd = await attempt(() => getRoute(s, e, 'driving'));
  const back = await attempt(async () => { const r = await getRoute(e, s, 'driving'); return r ? { ...r, pts: r.pts.slice().reverse() } : null; });
  const fwdOk = score(fwd) <= good, backOk = score(back) <= good;
  const desc = r => r ? `${r.pts.length} pts, ${computePathLengthMeters(r.pts)} m (×${score(r).toFixed(2)} straight)` : 'none';
  routeDebug.push(`A→B: ${desc(fwd)}`, `B→A: ${desc(back)}`);
  if (fwdOk && backOk) {
    const median = medianOfCarriageways(fwd.pts, back.pts);
    routeDebug.push(median ? 'median used' : 'median not used');
    if (median) return { pts: median, roadName: fwd.roadName || back.roadName, median: true };
    // Both directions use the same line: an ordinary two-way road, already its centre line
    if (typicalGap(fwd.pts, back.pts) < 6) return fwd;
    // Both look direct but don't run side by side: one is probably a short loop through side
    // streets. Keep the shorter, and look for the other carriageway beside it.
    const fwdBest = score(fwd) <= score(back);
    const direct = fwdBest ? fwd : back;
    const other = await otherCarriageway(direct.pts, !fwdBest, getRoute, score, good);
    const m2 = other ? medianOfCarriageways(direct.pts, other.pts) : null;
    routeDebug.push(m2 ? 'median used (other carriageway found)' : 'kept the shorter direction');
    return m2 ? { pts: m2, roadName: direct.roadName || other.roadName, median: true } : direct;
  }
  // One direction is direct, the other loops round (both pins landed on one carriageway of a
  // divided road, so the other way has to U-turn). The loop still runs along the opposite
  // carriageway for most of the way: take the median against the part of it beside the direct route.
  if (fwdOk !== backOk) {
    const direct = fwdOk ? fwd : back, loop = fwdOk ? back : fwd;
    if (loop) {
      const median = medianOfCarriageways(direct.pts, loop.pts);
      routeDebug.push(median ? 'median used (against the U-turn route)' : 'U-turn route not beside it');
      if (median) return { pts: median, roadName: direct.roadName || loop.roadName, median: true };
    }
    // Ask again for the looping direction with both pins moved across the road, so the
    // route starts and ends on the other carriageway. Traffic keeps left in India, so the
    // A→B carriageway is on the left when travelling from A to B.
    const other = await otherCarriageway(direct.pts, !fwdOk, getRoute, score, good);
    if (other) {
      const median = medianOfCarriageways(direct.pts, other.pts);
      routeDebug.push(median ? 'median used (other carriageway found)' : 'other carriageway not beside it');
      if (median) return { pts: median, roadName: direct.roadName || other.roadName, median: true };
    } else routeDebug.push('other carriageway not found');
    return direct;  // a true one-way street: the direct direction is right
  }
  await attempt(() => getRoute(s, e, 'walking'));
  tries.sort((a, b) => score(a) - score(b));
  return tries[0] || null;
}

// ---- Search mode: start and stop as draggable pins ----
function routePinIcon(which) {
  const col = which === 'start' ? '#16A34A' : '#DC2626';
  return window.L.divIcon({
    className: 'route-pin-wrap',
    html: `<div class="route-pin" style="--pin:${col}"><span>${which === 'start' ? 'A' : 'B'}</span></div>`,
    iconSize: [30, 40], iconAnchor: [15, 38], tooltipAnchor: [0, 0]
  });
}

function setPinInput(which, label) {
  const input = byId(`addr-${which}-input`); if (input) input.value = label;
  const box = byId(`addr-${which}-results`); if (box) box.innerHTML = '';
  const dot = byId(`addr-${which}-dot`); if (dot) dot.style.background = dot.style.borderColor;
}

// Dragged a pin: keep it inside the region, then redraw the road
function moveRoutePin(which, latlng, marker) {
  const p = { lat: Number(latlng.lat), lng: Number(latlng.lng) };
  if (!isPointWithinMMR(p)) {
    const old = addrPicks[which];
    if (marker && old) marker.setLatLng([old.lat, old.lng]);
    setAddrStatus('Pins have to stay inside the Mumbai region.', 'warn');
    return;
  }
  addrPicks[which] = { ...p, name: 'Pin on the map' };
  setPinInput(which, 'Pin on the map');
  if (addrPicks.start && addrPicks.stop) buildRouteFromAddresses();
  else syncAuditMapOverlays(false);
}

// Tapped the map in search mode: drop whichever pin is missing
function placeRoutePinFromMap(p) {
  if (!canEditRoute()) return;
  if (!isPointWithinMMR(p)) { setAddrStatus('Please tap inside the Mumbai region.', 'warn'); return; }
  const which = !addrPicks.start ? 'start' : (!addrPicks.stop ? 'stop' : null);
  if (!which) { setAddrStatus('Drag the A or B pin to move it.'); return; }
  addrPicks[which] = { ...p, name: 'Pin on the map' };
  setPinInput(which, 'Pin on the map');
  if (addrPicks.start && addrPicks.stop) buildRouteFromAddresses();
  else {
    const how = routeMethod === 'search' ? 'search or tap' : 'tap';
    setAddrStatus(which === 'start' ? `Start (A) pinned. Now ${how} where you stopped.` : `Stop (B) pinned. Now ${how} where you started.`);
    syncAuditMapOverlays(false);
  }
}

function resetAddressSearch() {
  addrPicks = { start: null, stop: null };
  addrResults = { start: [], stop: [] };
  ['start', 'stop'].forEach(w => { const i = byId(`addr-${w}-input`); if (i) i.value = ''; const b = byId(`addr-${w}-results`); if (b) b.innerHTML = ''; const d = byId(`addr-${w}-dot`); if (d) d.style.background = ''; });
  setAddrStatus('');
}

// ---- Overlap warning while tracing a new road ----
function findOverlappingRoads(pts, excludeRoadId = null) {
  if (!Array.isArray(pts) || pts.length < 2) return [];
  return (allSegments || [])
    .filter(seg => Number(seg.roadId) !== Number(excludeRoadId))
    .map(seg => ({ seg, share: overlapShare(pts, segmentLines(seg)) }))
    .filter(o => o.share >= OVERLAP_WARN_SHARE)
    .sort((a, b) => b.share - a.share);
}

function pendingOverlaps() {
  if (!currentSession || currentSession.isExistingRoad || currentSession.isEditingSavedEntry || isSessionReadOnly()) return [];
  const dismissed = new Set((currentSession.overlapDismissed || []).map(Number));
  return findOverlappingRoads(getCurrentPathPoints()).filter(o => !dismissed.has(Number(o.seg.roadId)));
}

function renderOverlapWarning() {
  const box = byId('overlap-warning');
  if (!box) return;
  const hits = pendingOverlaps();
  box.classList.toggle('hidden', !hits.length);
  if (!hits.length) { box.innerHTML = ''; return; }
  const { seg, share } = hits[0];
  const more = hits.length > 1 ? ` It also overlaps ${hits.length - 1} other rated road${hits.length > 2 ? 's' : ''}.` : '';
  box.innerHTML = `
    <div class="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs sm:text-sm text-amber-950 space-y-2.5" role="alert">
      <div><strong>This route overlaps ${escapeHtml(seg.roadName)}</strong> (${escapeHtml(seg.locality)}, ${seg.submissionCount} rating${seg.submissionCount === 1 ? '' : 's'}), which is already on the map. About ${Math.round(share * 100)}% of your route runs along it.${more}</div>
      <div class="flex flex-wrap gap-2">
        <button type="button" onclick="switchToOverlappingRoad('${escapeAttr(seg.id)}')" class="px-3 py-1.5 rounded-lg bg-audit-ink text-white text-xs font-extrabold hover:bg-gray-800 transition">Rate ${escapeHtml(seg.roadName)} instead</button>
        <button type="button" onclick="dismissOverlap(${Number(seg.roadId)})" class="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-950 text-xs font-bold hover:bg-amber-100 transition">It's a different stretch</button>
      </div>
    </div>`;
}

function dismissOverlap(roadId) {
  if (!currentSession) return;
  markAuditFormDirty();
  const set = new Set((currentSession.overlapDismissed || []).map(Number));
  set.add(Number(roadId));
  currentSession.overlapDismissed = Array.from(set);
  renderOverlapWarning();
}

// Keep everything already answered, but rate the existing road (its route replaces the traced one)
function switchToOverlappingRoad(segId) {
  const seg = (allSegments || []).find(s => s.id === segId);
  if (!seg || !currentSession) return;
  const prev = currentSession;
  const session = buildRatingSessionForSegment(seg, true);
  session.scores = { ...prev.scores };
  session.notes = { ...prev.notes };
  session.safetyDetail = prev.safetyDetail ? { ...prev.safetyDetail } : session.safetyDetail;
  session.crossingDetail = prev.crossingDetail ? { ...prev.crossingDetail } : session.crossingDetail;
  session.shadeDetail = prev.shadeDetail ? { ...prev.shadeDetail } : session.shadeDetail;
  session.accessDetail = prev.accessDetail ? { ...prev.accessDetail } : session.accessDetail;
  session.levelDetail = prev.levelDetail ? { ...prev.levelDetail } : session.levelDetail;
  session.accessChecked = Array.isArray(prev.accessChecked) ? prev.accessChecked.slice() : [];
  session.timingSlot = prev.timingSlot;
  session.auditDate = prev.auditDate || session.auditDate;
  session.reviewerName = prev.reviewerName;
  if (!session.pedestrianStreet && prev.widthBandCode && prev.widthBandCode !== 'pedestrian') {
    session.widthBandCode = prev.widthBandCode;
    session.noFootpath = prev.widthBandCode === 'none';
  }
  if (session.pedestrianStreet) { session.widthBandCode = 'pedestrian'; session.scores.footpath = computeMatrixWidthScore('pedestrian', session.density); }
  else if (session.widthBandCode) session.scores.footpath = computeMatrixWidthScore(session.widthBandCode, session.density);
  if (session.noFootpath) session.scores.continuity = 0;
  session.sideMode = prev.sideMode;
  session.sideRole = prev.sideMode === 'one' ? 'worse' : null;
  session.side = prev.sideMode === 'one' ? prev.side : null;
  waypointPlacementPaused = false;
  roadSourceMode = 'existing';
  showExistingPicker = false;
  currentSession = session;
  renderFieldAuditView();
  markAuditFormDirty();
  showBanner(`Now rating ${seg.roadName}. Your answers so far are kept; the road's details and route come from the map.`, 'info', 5500);
  setTimeout(() => { try { leafletMapInstance?.invalidateSize(); } catch (_) {} }, 50);
}

// Gentle note when a traced route is long: shorter ratings are more precise
const LONG_ROUTE_M = 500;
function renderLongRouteNote() {
  const box = byId('long-route-note');
  if (!box) return;
  const isNew = currentSession && !currentSession.isExistingRoad && !currentSession.isEditingSavedEntry && !isSessionReadOnly();
  const len = isNew ? (computePathLengthMeters(getCurrentPathPoints()) || 0) : 0;
  const show = len > LONG_ROUTE_M;
  box.classList.toggle('hidden', !show);
  box.classList.toggle('inline-flex', show);
  // A small tag beside the length; the advice is in its pop-up
  box.innerHTML = show ? `<span class="inline-flex items-center rounded-full bg-amber-50 border border-amber-300 px-2 py-0.5 text-[11px] font-bold text-amber-800">Long stretch<button type="button" class="ctx-hint" data-hint="Ratings are most useful for one block at a time, junction to junction, ideally under ${LONG_ROUTE_M} m. If conditions change along the way, consider rating it as separate stretches." aria-label="About long stretches" onclick="showCtxHint(event, this)">i</button></span>` : '';
}

function syncAuditMapOverlays(fitToLine = false) {
  renderRoadSidesField();
  renderOverlapWarning();
  renderLongRouteNote();
  maybeSuggestLocality();
  updateBasemapToggleButtonText();
  updateAuditLineSummaryDom();
  if (useLeafletEsri && syncLeafletMapOverlays(fitToLine)) return;

  const container = byId('audit-line-map');
  if (!container) return;
  if (!auditMapCanvas || !container.contains(auditMapCanvas)) {
    container.innerHTML = '';
    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    auditMapCanvas = canvas;
    canvas.addEventListener('click', ev => {
      if (!canEditRoute()) return;
      if (waypointPlacementPaused) {
        showBanner('Paused. Press Resume under the map to add points.', 'info', 2500);
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      appendAuditWaypoint({
        lng: MMR_BOUNDS.minLng + Math.max(0, Math.min(1, x / rect.width)) * (MMR_BOUNDS.maxLng - MMR_BOUNDS.minLng),
        lat: MMR_BOUNDS.maxLat - Math.max(0, Math.min(1, y / rect.height)) * (MMR_BOUNDS.maxLat - MMR_BOUNDS.minLat)
      });
    });
  }
  if (!auditMapResizeBound) {
    auditMapResizeBound = true;
    window.addEventListener('resize', () => {
      if (appMode === 'audit' && currentView === 'audit') {
        syncAuditMapOverlays(false);
      }
    });
  }
  const rect = auditMapCanvas.getBoundingClientRect();
  const width = Math.max(240, Math.round(rect.width || 600));
  const height = Math.max(180, Math.round(rect.height || 360));
  const dpr = Math.min((typeof window.devicePixelRatio === 'number' ? window.devicePixelRatio : 1), 2);
  auditMapCanvas.width = Math.round(width * dpr);
  auditMapCanvas.height = Math.round(height * dpr);
  const ctx = auditMapCanvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = mapBasemapMode === 'satellite' ? '#1E293B' : '#F8FAFC';
  ctx.fillRect(0, 0, width, height);

  const spanLng = Math.max(0.05, MMR_BOUNDS.maxLng - MMR_BOUNDS.minLng);
  const spanLat = Math.max(0.05, MMR_BOUNDS.maxLat - MMR_BOUNDS.minLat);
  const toPx = pt => ({
    x: 16 + ((pt.lng - MMR_BOUNDS.minLng) / spanLng) * Math.max(40, width - 32),
    y: 16 + (1 - (pt.lat - MMR_BOUNDS.minLat) / spanLat) * Math.max(40, height - 32)
  });

  ctx.beginPath();
  MMR_POLYGON.forEach(([lat, lng], idx) => {
    const p = toPx({ lat, lng });
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
  ctx.strokeStyle = '#D97706';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const pts = getCurrentPathPoints();
  if (pts.length >= 2) {
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const p = toPx(pt);
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = '#14181F';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  pts.forEach((pt, idx) => {
    const p = toPx(pt);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = idx === 0 ? '#FDC700' : '#14181F';
    ctx.fill();
  });

  ctx.restore();
}

// ---- Sides of the road ----
// Sides are stored as compass footpaths (N/S/E/W) but named by the traffic beside them.
// Traffic keeps left in India, so the west footpath of a north–south road runs along the northbound lane.
const SIDE_LABELS = { W: 'Northbound side', E: 'Southbound side', N: 'Eastbound side', S: 'Westbound side' };
const SIDE_CHIP = { W: 'Along northbound lane', E: 'Along southbound lane', N: 'Along eastbound lane', S: 'Along westbound lane' };
const SIDE_COMPASS = { W: 'west footpath', E: 'east footpath', N: 'north footpath', S: 'south footpath' };
const SIDE_OPPOSITE = { N: 'S', S: 'N', E: 'W', W: 'E' };

// Which pair of sides a traced route has: a road running north–south has an east and a west side
function routeSidePair(points) {
  const pts = Array.isArray(points) ? points.filter(p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng)) : [];
  if (pts.length < 2) return null;
  const a = pts[0], b = pts[pts.length - 1];
  const dLat = b.lat - a.lat;
  const dLng = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  if (Math.abs(dLat) < 1e-7 && Math.abs(dLng) < 1e-7) return null;
  return Math.abs(dLng) >= Math.abs(dLat) ? ['N', 'S'] : ['W', 'E'];
}

// Unit vectors (east, north) for each compass footpath
const SIDE_VEC = { N: [0, 1], S: [0, -1], E: [1, 0], W: [-1, 0] };

// Route direction from Start to Stop in local metres (east, north)
function routeVectorMeters(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const a = pts[0], b = pts[pts.length - 1];
  const dx = (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  const dy = (b.lat - a.lat) * 110540;
  const len = Math.hypot(dx, dy);
  return len > 0 ? { dx: dx / len, dy: dy / len } : null;
}

// Which compass footpath is on your left when walking from Start to Stop
function leftSideCode(pts, pair) {
  const v = routeVectorMeters(pts);
  if (!v || !pair) return null;
  const left = [-v.dy, v.dx];
  return pair.reduce((best, code) => {
    const d = SIDE_VEC[code][0] * left[0] + SIDE_VEC[code][1] * left[1];
    return d > best.d ? { code, d } : best;
  }, { code: null, d: -Infinity }).code;
}

// ---- Start and end place names (shown in the side diagram and with the rating) ----
const placeNameCache = new Map();
let placeNameLastCall = 0;

async function reverseGeocodeName(p) {
  const key = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
  if (placeNameCache.has(key)) return placeNameCache.get(key);
  const firstPart = t => String(t || '').split(',')[0].trim();
  let name = '';
  if (useOlaMaps() && !olaSearchBroken) {
    try {
      const res = await fetch(`https://api.olamaps.io/places/v1/reverse-geocode?latlng=${p.lat},${p.lng}&api_key=${encodeURIComponent(OLA_MAPS_API_KEY)}`);
      if (res.ok) {
        const d = await res.json();
        const list = Array.isArray(d?.results) ? d.results : [];
        // Prefer a landmark or building over a bare road name
        const landmark = list.find(r => r && r.name && !/\b(road|rd|marg|lane|street|highway)\b/i.test(r.name));
        name = (landmark || list[0] || {}).name || firstPart((list[0] || {}).formatted_address);
      } else if (res.status === 401 || res.status === 403) markOlaRefused(new Error(`HTTP ${res.status}`));
    } catch (_) {}
  }
  if (!name) {
    try {
      const wait = 1100 - (Date.now() - placeNameLastCall);  // Nominatim: one request a second
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      placeNameLastCall = Date.now();
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=en&lat=${p.lat}&lon=${p.lng}`);
      if (res.ok) {
        const d = await res.json();
        const a = d?.address || {};
        name = d?.name || a.amenity || a.building || a.shop || a.office || a.public_building || a.road || firstPart(d?.display_name);
      }
    } catch (_) {}
  }
  name = String(name || '').trim().slice(0, 60);
  if (name) placeNameCache.set(key, name);
  return name;
}

// Fill currentSession.startName / stopName for the ends of the route, once per route
function ensureEndpointNames() {
  const session = currentSession;
  if (!session || isSessionReadOnly()) return;
  const pts = getCurrentPathPoints();
  if (pts.length < 2) return;
  const a = pts[0], b = pts[pts.length - 1];
  const key = `${a.lat.toFixed(4)},${a.lng.toFixed(4)}|${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
  if (session.endpointKey === key) return;
  session.endpointKey = key;
  const near = (p, q) => q && Number.isFinite(q.lat) && computePathLengthMeters([p, q]) <= 80;
  const searched = (which, p) => {
    const pick = addrPicks[which];
    return pick && near(p, pick) && pick.name && !/^(Pin on the map|Start of your line|End of your line)$/.test(pick.name)
      ? String(pick.name).split(',')[0].trim() : '';
  };
  const sName = searched('start', a), eName = searched('stop', b);
  Promise.all([sName || reverseGeocodeName(a), eName || reverseGeocodeName(b)]).then(([n1, n2]) => {
    if (currentSession !== session || session.endpointKey !== key) return;
    session.startName = n1 || '';
    session.stopName = n2 || '';
    renderRoadSidesField();
    if (wizardStep === 4) renderReviewSummary();
  });
}

function shortPlace(name, max = 18) {
  const t = String(name || '').trim();
  return t.length > max ? t.slice(0, max - 1).trim() + '…' : t;
}

// Small diagram of the traced road, turned to match the map, with two tappable footpaths
function sideDiagramSvg(pts, pair, selected, readOnly, names = {}) {
  const v = routeVectorMeters(pts);
  const leftCode = leftSideCode(pts, pair);
  if (!v || !leftCode) return '';
  const rightCode = pair.find(c => c !== leftCode);
  const W = 400, H = 210, cx = W / 2, cy = H / 2;
  const ux = v.dx, uy = -v.dy;          // along the road, in screen coordinates (y down)
  const nx = uy, ny = -ux;              // towards the left footpath, in screen coordinates
  const roadHalf = 16, fpGap = 3, fpW = 12;
  const CHAR_W = 5.6;                   // rough width of one 9.5px bold character
  const startName = String(names.start || '').trim() || 'Start';
  const stopName = String(names.stop || '').trim() || 'Stop';
  // Flat-ish roads put the place names beside the ends, so leave room for them
  const flat = Math.abs(ux) >= 0.5;
  const nameRoom = flat ? Math.min(104, Math.max(startName.length, stopName.length) * CHAR_W) + 24 : 44;
  // Road length that fits the box whichever way it points (room left for the names and labels)
  const L = Math.max(56, Math.min(115, (W / 2 - nameRoom) / Math.max(Math.abs(ux), 0.01), (H / 2 - 36) / Math.max(Math.abs(uy), 0.01)));
  const pt = (a, b) => `${(cx + ux * a + nx * b).toFixed(1)},${(cy + uy * a + ny * b).toFixed(1)}`;
  const quad = (b0, b1) => `${pt(-L, b0)} ${pt(L, b0)} ${pt(L, b1)} ${pt(-L, b1)}`;
  const fp = (code, sign) => {
    const on = selected === code;
    const b0 = sign * (roadHalf + fpGap), b1 = sign * (roadHalf + fpGap + fpW);
    return `<polygon points="${quad(b0, b1)}" fill="${on ? '#FDC700' : '#E5E7EB'}" stroke="${on ? '#14181F' : '#9CA3AF'}" stroke-width="${on ? 2 : 1.2}"
        ${readOnly ? '' : `onclick="setRoadSide('${code}')" style="cursor:pointer"`} role="button" aria-label="${escapeAttr(SIDE_CHIP[code] + ', ' + SIDE_COMPASS[code])}"><title>${escapeHtml(SIDE_CHIP[code])} (${escapeHtml(SIDE_COMPASS[code])})</title></polygon>`;
  };
  // Lane arrows: traffic keeps left, so the lane next to the left footpath flows from Start to Stop
  const arrow = (along0, along1, off) => {
    const [x0, y0] = pt(along0, off).split(',').map(Number), [x1, y1] = pt(along1, off).split(',').map(Number);
    const ang = Math.atan2(y1 - y0, x1 - x0), h = 5;
    const hx1 = x1 - h * Math.cos(ang - 0.5), hy1 = y1 - h * Math.sin(ang - 0.5);
    const hx2 = x1 - h * Math.cos(ang + 0.5), hy2 = y1 - h * Math.sin(ang + 0.5);
    return `<path d="M${x0},${y0} L${x1},${y1} M${hx1.toFixed(1)},${hy1.toFixed(1)} L${x1},${y1} L${hx2.toFixed(1)},${hy2.toFixed(1)}" stroke="#FFFFFF" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>`;
  };
  // Label beside its footpath: to the side for upright roads, above/below for flat ones
  const label = (code, sign) => {
    const dirX = nx * sign, dirY = ny * sign;
    let [x, y] = pt(0, sign * (roadHalf + fpGap + fpW + 8)).split(',').map(Number);
    let anchor = 'middle';
    if (dirX > 0.45) anchor = 'start';
    else if (dirX < -0.45) anchor = 'end';
    // tilted roads: the label is wide, so move it further out to clear the slanted footpath
    if (anchor === 'middle') { const extra = 42 * Math.abs(dirX); y += dirY > 0 ? 8 + extra : -16 - extra; }
    else y -= 4;
    x = Math.max(anchor === 'end' ? 120 : 6, Math.min(anchor === 'start' ? W - 120 : W - 6, x));
    y = Math.max(12, Math.min(H - 16, y));
    const on = selected === code;
    const hand = sign > 0 ? 'your left' : 'your right';
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="10.5" font-weight="${on ? 800 : 700}" fill="#14181F" ${readOnly ? '' : `onclick="setRoadSide('${code}')" style="cursor:pointer"`}>${escapeHtml(SIDE_CHIP[code])}<tspan x="${x.toFixed(1)}" dy="12" font-size="9.5" font-weight="600" fill="#6B7280">${hand}, walking A → B</tspan></text>`;
  };
  // A and B (the real places): written just past the marker, on the far side from the road,
  // and shortened to the room left so they never run over the drawing
  const endLabel = (name, sign) => {
    const [mx, my] = pt(sign * (L + 2), 0).split(',').map(Number);   // the marker
    const ox = ux * sign, oy = uy * sign;                              // pointing away from the road
    let x, y, anchor, room;
    if (Math.abs(ox) >= 0.35) {
      // beside the marker, reading away from the road
      anchor = ox > 0 ? 'start' : 'end';
      x = mx + (ox > 0 ? 12 : -12) + ox * 2;
      y = my + 3.5 + oy * 10;
      room = ox > 0 ? W - 4 - x : x - 4;
    } else {
      // above or below the marker
      anchor = 'middle';
      x = Math.max(60, Math.min(W - 60, mx));
      y = oy > 0 ? my + 22 : my - 13;
      room = 2 * Math.min(x - 4, W - 4 - x);
    }
    y = Math.max(10, Math.min(H - 4, y));
    const text = shortPlace(name, Math.max(6, Math.floor(room / CHAR_W)));
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="9.5" font-weight="800" fill="#14181F"
        stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round" paint-order="stroke"><title>${escapeHtml(name)}</title>${escapeHtml(text)}</text>`;
  };
  const [sx, sy] = pt(-L - 2, 0).split(',').map(Number);
  const [ex, ey] = pt(L + 2, 0).split(',').map(Number);
  return `<svg viewBox="0 0 ${W} ${H}" class="w-full max-w-sm h-auto select-none" role="group" aria-label="Choose a footpath">
      <polygon points="${quad(-roadHalf, roadHalf)}" fill="#4B5563"/>
      <line x1="${pt(-L, 0).split(',')[0]}" y1="${pt(-L, 0).split(',')[1]}" x2="${pt(L, 0).split(',')[0]}" y2="${pt(L, 0).split(',')[1]}" stroke="#FDC700" stroke-width="1.5" stroke-dasharray="7 6"/>
      ${arrow(-34, 6, roadHalf / 2)}${arrow(34, -6, -roadHalf / 2)}
      ${fp(leftCode, 1)}${fp(rightCode, -1)}
      <circle cx="${sx}" cy="${sy}" r="8" fill="#16A34A" stroke="#FFFFFF" stroke-width="2"/>
      <text x="${sx}" y="${(sy + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#FFFFFF">A</text>
      <circle cx="${ex}" cy="${ey}" r="8" fill="#DC2626" stroke="#FFFFFF" stroke-width="2"/>
      <text x="${ex}" y="${(ey + 3.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#FFFFFF">B</text>
      ${endLabel(startName, -1)}${endLabel(stopName, 1)}
      ${label(leftCode, 1)}${label(rightCode, -1)}
      <g transform="translate(${W - 18},20)"><path d="M0,-11 L5,4 L0,1 L-5,4 Z" fill="#14181F"/><text x="0" y="16" text-anchor="middle" font-size="9" font-weight="800" fill="#14181F">N</text></g>
    </svg>`;
}

// On the route map: both footpaths as lines beside the route; the chosen one in yellow
let leafletSideLayers = [];
function drawSideFootpathsOnAuditMap() {
  const map = leafletMapInstance;
  leafletSideLayers.forEach(l => { try { l.remove(); } catch (_) {} });
  leafletSideLayers = [];
  if (!map || !window.L || !currentSession || currentSession.sideMode !== 'one') return;
  const pts = getCurrentPathPoints();
  const pair = routeSidePair(pts);
  if (!pair) return;
  const smooth = pts.length >= 3 ? buildSmoothCurve(pts, 14) : pts;
  const lat0 = smooth[0].lat;
  const mx = 111320 * Math.cos((lat0 * Math.PI) / 180), my = 110540;
  const offsetLine = (code) => {
    const [vx, vy] = SIDE_VEC[code];
    return smooth.map((p, i) => {
      const a = smooth[Math.max(0, i - 1)], b = smooth[Math.min(smooth.length - 1, i + 1)];
      let tx = (b.lng - a.lng) * mx, ty = (b.lat - a.lat) * my;
      const len = Math.hypot(tx, ty) || 1; tx /= len; ty /= len;
      let nxm = -ty, nym = tx;                     // a normal to the road here
      if (nxm * vx + nym * vy < 0) { nxm = -nxm; nym = -nym; } // point it towards the chosen footpath
      const d = 11;
      return [p.lat + (nym * d) / my, p.lng + (nxm * d) / mx];
    });
  };
  pair.forEach(code => {
    const on = currentSession.side === code;
    const line = window.L.polyline(offsetLine(code), {
      color: on ? '#FDC700' : '#9CA3AF', weight: on ? 6 : 4, opacity: on ? 1 : 0.8, dashArray: on ? null : '6 6', lineCap: 'round'
    }).addTo(map);
    line.bindTooltip(`${SIDE_CHIP[code]} (${SIDE_COMPASS[code]})`, { sticky: true });
    if (!isSessionReadOnly()) line.on('click', (e) => { if (e && e.originalEvent) window.L.DomEvent.stop(e.originalEvent); setRoadSide(code); });
    leafletSideLayers.push(line);
  });
}

function sideDescription(sub) {
  if (!sub || sub.sideMode !== 'one' || !SIDE_LABELS[sub.side]) return '';
  return `Footpath ${SIDE_CHIP[sub.side].toLowerCase()}`;
}

// Short note on how much to trust a road's or part's colour
function freshnessNoteHtml(seg, part = null) {
  const item = part || seg;
  if (!item) return '';
  let msg = '';
  if (item.stale) msg = 'No ratings in 2 years. Needs a fresh rating.';
  else if ((item.ratingCount ?? item.currentCount) === 1) msg = 'Only 1 rating so far.';
  else if (item.faded) msg = 'Last rated over a year ago.';
  return msg ? `<div class="rounded-lg bg-gray-50 border border-gray-200 px-2.5 py-1.5 text-[11px] text-audit-slate">${msg}</div>` : '';
}

// Road sidebar: each part of a long road with its own score
function byPartHtml(seg, slotFilter) {
  const parts = Array.isArray(seg?.parts) ? seg.parts : [];
  if (parts.length < 2) return '';
  const rows = parts.map((part, i) => {
    const sc = part.stale ? null : getActiveScoreForPart(part, seg, slotFilter);
    return `<li class="flex items-center gap-2 text-[11px] ${part.faded ? 'opacity-70' : ''}">
        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${part.stale ? '#9CA3AF' : scoreToColorHex(sc)}"></span>
        <span class="text-audit-slate">Stretch ${i + 1}</span>
        <span class="text-audit-muted tabular-nums">${part.lengthMeters} m · ${part.stale ? 'no recent ratings' : `${part.ratingCount} rating${part.ratingCount === 1 ? '' : 's'}`}${part.faded ? ' · over a year old' : ''}</span>
        <strong class="ml-auto tabular-nums" style="color:${scoreToColorHex(sc)}">${sc !== null ? sc.toFixed(1) : '—'}</strong>
      </li>`;
  }).join('');
  return `<div class="space-y-1">
      <div class="text-[11px] font-bold text-audit-ink inline-flex items-center">By stretch${hintIcon('Different people rated different stretches of this road. Each stretch is coloured by the median of only the ratings that cover it. Tap a stretch on the map to see its score.')}</div>
      <ul class="space-y-1">${rows}</ul>
    </div>`;
}

// Road sidebar: medians of ratings that cover one side only (the map colour still uses every rating)
function bySideHtml(seg) {
  const recs = (seg && Array.isArray(seg.submissions) ? seg.submissions : []).filter(r => SIDE_LABELS[r.side] && hasRecordedScore(r.score));
  if (!recs.length) return '';
  const groups = new Map();
  recs.forEach(r => { if (!groups.has(r.side)) groups.set(r.side, []); groups.get(r.side).push(Number(r.score)); });
  const parts = Array.from(groups.entries()).map(([side, vals]) => {
    const med = computeMedian(vals);
    return `<span class="inline-flex items-baseline gap-1"><span class="text-audit-slate">${escapeHtml(SIDE_CHIP[side])}</span><strong class="tabular-nums" style="color:${scoreToColorHex(med)}">${med.toFixed(1)}</strong><span class="text-audit-muted">(${vals.length})</span></span>`;
  });
  return `<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
      <span class="font-bold text-audit-ink inline-flex items-center">By side${hintIcon('Medians of ratings that cover one side of the road only. The number in brackets is how many ratings. The road\'s colour on the map still uses every rating.')}</span>
      ${parts.join('<span class="text-audit-line">|</span>')}
    </div>`;
}

function renderRoadSidesField() {
  const box = byId('road-sides-field');
  if (!box || !currentSession) return;
  const readOnly = isSessionReadOnly();
  const answered = currentSession.sidesAnswered !== false;
  const mode = !answered ? null : (currentSession.sideMode === 'one' ? 'one' : 'both');
  const card = byId('road-sides-card');
  if (card) {
    card.classList.toggle('border-rose-300', !answered && !readOnly);
    card.classList.toggle('bg-rose-50/40', !answered && !readOnly);
    card.classList.toggle('border-audit-line', answered || readOnly);
  }
  const pair = routeSidePair(getCurrentPathPoints());
  if (currentSession.side && (!pair || !pair.includes(currentSession.side))) currentSession.side = null;
  const sNames = { start: currentSession.startName || '', stop: currentSession.stopName || '' };
  if (!readOnly && getCurrentPathPoints().length >= 2) ensureEndpointNames();
  const chip = (on, label, sub, onclick) => `<button type="button" role="radio" aria-checked="${on}" ${readOnly ? 'disabled' : ''} onclick="${onclick}"
      class="px-3.5 py-3 rounded-xl border text-left transition disabled:opacity-60 disabled:cursor-not-allowed ${on ? 'bg-audit-accentSoft border-audit-ink ring-1 ring-audit-ink' : 'bg-white border-gray-300 hover:border-gray-400 hover:bg-gray-50'}">
        <span class="block text-sm font-bold text-audit-ink">${label}</span>
        <span class="block text-[11px] text-audit-muted mt-0.5">${sub}</span>
      </button>`;
  const isOther = currentSession.sideRole === 'other';
  let html = `${!answered && !readOnly ? '<span class="inline-block text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5">Still to pick</span>' : ''}
    <div role="radiogroup" aria-label="Sides of the road" class="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:max-w-xl">
      ${chip(mode === 'both', 'Yes, similar', 'Rate the road as a whole', "setRoadSideMode('both')")}
      ${chip(mode === 'one', isOther ? 'No, rating one side' : 'No, one side is worse', isOther ? 'This rating is for one footpath' : 'Rate the worse footpath first', "setRoadSideMode('one')")}
    </div>`;
  if (mode === 'one' && !isOther) {
    html += `<div class="flex gap-3 rounded-xl border-2 border-amber-400 bg-amber-50 px-3.5 py-3">
        <span class="w-8 h-8 rounded-full bg-amber-400 text-audit-ink flex items-center justify-center shrink-0 text-base font-extrabold" aria-hidden="true">!</span>
        <div class="min-w-0">
          <div class="text-sm font-extrabold text-audit-ink">Rate the worse footpath first</div>
          <p class="text-xs text-audit-slate mt-0.5">Pick the side that is harder to walk on: narrower, more broken or more blocked. A road is only as good as its worse side for the people who have to use it, and that side shows where fixing is needed first.</p>
          <p class="text-xs text-audit-slate mt-1">You can rate the better side straight after, before you submit.</p>
        </div>
      </div>`;
  }
  if (mode === 'one') {
    if (!pair) {
      html += `<p class="text-[11px] font-semibold text-audit-ink bg-audit-accentSoft/70 border border-audit-accent/60 rounded-lg px-2.5 py-1.5">Trace the road on the map from where you started to where you stopped. A small drawing will appear here so you can tap the worse footpath.</p>`;
    } else {
      html += `<div class="rounded-xl border border-audit-line bg-gray-50 p-3 space-y-1">
          <div class="${isOther ? 'text-[11px] font-bold text-audit-slate' : 'text-sm font-extrabold text-audit-ink'}">${isOther ? 'Tap the footpath you are rating.' : 'Tap the worse footpath on the drawing.'}
            <span class="font-semibold text-audit-muted">The road is drawn the way it runs on the map.</span></div>
          <div class="text-[11px] text-audit-ink flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span class="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-600 text-white text-[9px] font-extrabold">A</span>
            <span class="font-semibold">${escapeHtml(sNames.start || 'Where you started')}</span>
            <span class="text-audit-muted">→</span>
            <span class="inline-flex items-center justify-center w-4 h-4 rounded-full bg-red-600 text-white text-[9px] font-extrabold">B</span>
            <span class="font-semibold">${escapeHtml(sNames.stop || 'Where you stopped')}</span>
          </div>
          <div class="flex justify-center">${sideDiagramSvg(getCurrentPathPoints(), pair, currentSession.side, readOnly, sNames)}</div>
          <div class="text-[11px] text-center font-bold ${currentSession.side ? 'text-audit-ink' : 'text-audit-muted'}">${currentSession.side ? `Selected: ${SIDE_CHIP[currentSession.side]}, on ${currentSession.side === leftSideCode(getCurrentPathPoints(), pair) ? 'your left' : 'your right'} walking from ${escapeHtml(sNames.start || 'A')} to ${escapeHtml(sNames.stop || 'B')}` : 'No footpath selected yet'}</div>
        </div>
        <p class="text-[11px] text-audit-muted">${isOther
          ? 'This rating is for the opposite footpath. Rate it on its own: the ratings start empty.'
          : 'You will rate this footpath first. After its ratings you can rate the opposite footpath too, before submitting.'}</p>`;
    }
  }
  box.innerHTML = html;
  drawSideFootpathsOnAuditMap();
  renderOtherSideQuestion();
}

// Bottom of the form: "Also rate the other footpath?" (only after picking one side, and not on the second rating)
function renderOtherSideQuestion() {
  const box = byId('other-side-question');
  if (!box || !currentSession) return;
  const show = false;  // replaced by the question after the ratings (openOtherSideModal)
  box.classList.toggle('hidden', !show);
  if (!show) { currentSession.alsoRateOtherSide = false; box.innerHTML = ''; updateSubmitLabelForOtherSide(); return; }
  const yes = Boolean(currentSession.alsoRateOtherSide);
  const chip = (on, label, val) => `<button type="button" role="radio" aria-checked="${on}" onclick="setAlsoRateOtherSide(${val})"
      class="min-w-[88px] px-5 py-2.5 rounded-xl border text-sm font-bold transition ${on ? 'bg-audit-accentSoft border-audit-accent text-audit-ink ring-1 ring-audit-accent' : 'bg-white border-gray-300 text-audit-slate hover:bg-gray-50'}">${label}</button>`;
  box.innerHTML = `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs px-5 py-7 sm:py-8 flex flex-col items-center text-center gap-4">
      <div class="space-y-1.5">
        <div class="text-base sm:text-lg font-extrabold text-audit-ink">Do you also want to rate the opposite footpath?</div>
        <div class="text-xs sm:text-sm text-audit-muted max-w-md mx-auto">Optional. If yes, a second form opens with the same road details and empty ratings for that side.</div>
      </div>
      <div role="radiogroup" aria-label="Also rate the opposite footpath" class="flex gap-3">
        ${chip(yes, 'Yes', 'true')}${chip(!yes, 'No', 'false')}
      </div>
    </div>`;
  updateSubmitLabelForOtherSide();
}

function setAlsoRateOtherSide(val) {
  if (!currentSession) return;
  currentSession.alsoRateOtherSide = Boolean(val);
  renderOtherSideQuestion();
}

function updateSubmitLabelForOtherSide() {
  const label = byId('submit-btn-label');
  if (!label || isSubmittingAudit || currentSession?.isEditingSavedEntry) return;
  label.textContent = pendingFirstSide ? 'Submit both footpaths' : 'Submit rating';
}

function setRoadSideMode(mode) {
  if (!currentSession || isSessionReadOnly()) return;
  markAuditFormDirty();
  currentSession.sideMode = mode === 'one' ? 'one' : 'both';
  currentSession.sidesAnswered = true;
  renderWizardStepper();
  if (currentSession.sideMode === 'both') { currentSession.side = null; currentSession.sideRole = null; }
  else if (!currentSession.sideRole) currentSession.sideRole = 'worse';
  renderRoadSidesField();
}

function setRoadSide(code) {
  if (!currentSession || isSessionReadOnly() || !SIDE_LABELS[code]) return;
  markAuditFormDirty();
  currentSession.side = code;
  renderRoadSidesField();
}

// After rating the worse side: a second rating for the other side, with empty ratings
function startOtherSideRating(submissionId) {
  try {
    const found = loadSavedSubmissions().find(item => item.submission?.submissionId === String(submissionId || ''));
    if (!found) return;
    const first = found.submission;
    const seg = (allSegments || []).find(s => Number(s.roadId) === Number(first.roadId));
    if (!seg) return;
    waypointPlacementPaused = false;
    roadSourceMode = 'existing';
    showExistingPicker = false;
    const session = buildRatingSessionForSegment(seg, true);
    session.timingSlot = first.timingSlot;
    session.auditDate = first.auditDate || session.auditDate;
    session.reviewerName = first.reviewerName && !isSignedIn() ? first.reviewerName : '';
    if (!session.roadSize && first.roadSize) { session.roadSize = first.roadSize; session.pedestrianStreet = first.roadSize === 'pedestrian'; }
    session.sideMode = 'one';
    session.sidesAnswered = true;
    session.side = SIDE_OPPOSITE[first.side] || null;
    session.sideRole = 'other';
    clearSideRatings(session);
    currentSession = session;
    hideSubmitFeedbackCard();
    appMode = 'audit';
    currentView = 'audit';
    syncModeAndViewVisibility();
    renderFieldAuditView();
    markAuditFormDirty();
    showBanner(`Rating the opposite footpath of "${seg.roadName}". Rate it from scratch: the ratings start empty.`, 'info', 5500);
    // Road details and route are already set, so go straight to the parameters
    setTimeout(() => byId('active-context-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  } catch (err) {
    surfaceRuntimeError('Rate the other side', err);
  }
}

// Road size changes which footpath options make sense
function applyRoadSize(value) {
  if (!currentSession) return;
  const size = ROAD_SIZE_IDS.includes(value) ? value : null;
  const wasPedestrian = Boolean(currentSession.pedestrianStreet);
  currentSession.roadSize = size;
  currentSession.pedestrianStreet = size === 'pedestrian';
  if (currentSession.pedestrianStreet) {
    // The whole street is walkable: footpath width is full marks
    if (currentSession.noFootpath) currentSession.scores.continuity = null;
    currentSession.noFootpath = false;
    currentSession.widthBandCode = 'pedestrian';
    currentSession.scores.footpath = computeMatrixWidthScore('pedestrian', currentSession.density);
  } else if (wasPedestrian || currentSession.widthBandCode === 'pedestrian') {
    currentSession.widthBandCode = null;
    currentSession.scores.footpath = null;
  }
}

function updateRoadMeta(field, value) {
  if (isSessionReadOnly()) return;
  if (currentSession?.isExistingRoad && field !== 'auditDate' && !(field === 'roadSize' && !currentSession.roadSizeFromRoad)) return;
  if (!['roadName', 'locality', 'auditDate', 'zoning', 'density', 'roadSize'].includes(field)) return;
  markAuditFormDirty();

  if (field === 'locality') { currentSession.localityTouched = true; byId('locality-suggest-note')?.classList.add('hidden'); updateLocalityNewNote(); }
  if (field === 'roadSize') {
    applyRoadSize(value);
    renderParameterCards();
    renderLiveScoreSummary();
    return;
  }
  if (field === 'zoning') {
    currentSession.zoning = normalizeZoningValue(value);
  } else if (field === 'density') {
    currentSession.density = normalizeDensityValue(value);
  } else {
    currentSession[field] = value;
  }

  const footerLabel = byId('footer-road-label');
  if (footerLabel) footerLabel.textContent = (currentSession.roadName || '').trim() || 'this road';

  if (field === 'density') {
    if (currentSession.widthBandCode) {
      currentSession.scores.footpath = computeMatrixWidthScore(
        currentSession.widthBandCode,
        currentSession.density
      );
    }
    renderParameterCards();
    renderLiveScoreSummary();
  } else if (field === 'zoning') {
    renderLiveScoreSummary();
  }
}

function updateSessionReviewerName(val) {
  if (isSessionReadOnly() || !currentSession) return;
  markAuditFormDirty();
  currentSession.reviewerName = String(val ?? '');
  const inputEl = byId('reviewer-name-input');
  if (inputEl) {
    const hasTyped = currentSession.reviewerName.trim().length > 0;
    inputEl.classList.toggle('bg-gray-50/80', !hasTyped);
    inputEl.classList.toggle('font-medium', !hasTyped);
    inputEl.classList.toggle('bg-white', hasTyped);
    inputEl.classList.toggle('font-bold', hasTyped);
  }
  renderReviewerCard();
  renderLiveScoreSummary();
  renderActiveContextHeading();
}

function setTimingSlot(slotId) {
  if (isSessionReadOnly() || !currentSession) return;
  if (!TIMING_SLOTS.some(s => s.id === slotId)) return;
  markAuditFormDirty();
  currentSession.timingSlot = slotId;
  renderTimingSlotButtons();
  renderLiveScoreSummary();
}

function updateSafetyDetail(field, value) {
  if (isSessionReadOnly() || !currentSession) return;
  markAuditFormDirty();
  if (!currentSession.safetyDetail) currentSession.safetyDetail = { eyes: null, lighting: null };
  const d = currentSession.safetyDetail;
  if (field === 'eyes') {
    const n = Number(value);
    const valid = (PARAMETERS.find(p => p.id === 'personal_safety')?.levels || []).map(l => l.score);
    d.eyes = value !== '' && value !== null && valid.includes(n) ? n : null;
  } else if (field === 'lighting') {
    d.lighting = SAFETY_LIGHTING_OPTIONS.some(o => o.id === value) ? value : null;
  }
  currentSession.scores.personal_safety = computeSafetyScore(d);
  renderLiveScoreSummary();
  renderParameterCards();
}

function updateCrossingDetail(field, value) {
  if (isSessionReadOnly() || !currentSession) return;
  markAuditFormDirty();
  if (!currentSession.crossingDetail) currentSession.crossingDetail = { across: null, along: null };
  const d = currentSession.crossingDetail;
  if (field === 'across') {
    const n = Number(value);
    const valid = (PARAMETERS.find(p => p.id === 'intersection')?.levels || []).map(l => l.score);
    d.across = value !== '' && value !== null && valid.includes(n) ? n : null;
  } else if (field === 'along') {
    d.along = CROSSING_ALONG_OPTIONS.some(o => o.id === value) ? value : null;
  }
  currentSession.scores.intersection = computeCrossingScore(d);
  renderLiveScoreSummary();
}

function pickShadePart(field, id) { withParamFlow('shade', () => pickShadePartNow(field, id)); }
function pickShadePartNow(field, id) {
  if (isSessionReadOnly() || !currentSession) return;
  markAuditFormDirty();
  if (!currentSession.shadeDetail) currentSession.shadeDetail = { shade: null, rest: null };
  const d = currentSession.shadeDetail;
  const list = field === 'shade' ? SHADE_PART_OPTIONS : REST_PART_OPTIONS;
  d[field] = list.some(o => o.id === id) ? id : null;
  delete d.legacy;  // re-rated in two parts
  currentSession.scores.shade = computeShadeScore(d);
  renderLiveScoreSummary();
  if (isParamDone('shade')) paramExpanded.delete('shade');
  renderParameterCards();
}

function pickLevelPart(field, id) { withParamFlow('level', () => pickLevelPartNow(field, id)); }
function pickLevelPartNow(field, id) {
  if (isSessionReadOnly() || !currentSession || currentSession.noFootpath) return;
  markAuditFormDirty();
  if (!currentSession.levelDetail) currentSession.levelDetail = { ramps: null, path: null };
  const d = currentSession.levelDetail;
  const list = field === 'ramps' ? LEVEL_RAMP_OPTIONS : LEVEL_PATH_OPTIONS;
  d[field] = list.some(o => o.id === id) ? id : null;
  currentSession.scores.level = computeLevelScore(d);
  renderLiveScoreSummary();
  if (isParamDone('level')) paramExpanded.delete('level');
  renderParameterCards();
}
function pickAccessPart(field, id) { withParamFlow('accessibility', () => pickAccessPartNow(field, id)); }
function pickAccessPartNow(field, id) {
  if (isSessionReadOnly() || !currentSession) return;
  markAuditFormDirty();
  if (!currentSession.accessDetail) currentSession.accessDetail = { move: null, sight: null };
  const d = currentSession.accessDetail;
  const list = field === 'move' ? ACCESS_MOVE_OPTIONS : ACCESS_SIGHT_OPTIONS;
  d[field] = list.some(o => o.id === id) ? id : null;
  delete d.legacy;
  currentSession.scores.accessibility = computeAccessScore(d);
  renderLiveScoreSummary();
  if (isParamDone('accessibility')) paramExpanded.delete('accessibility');
  renderParameterCards();
}
function toggleAccessChecked(id) { withParamFlow('accessibility', () => toggleAccessCheckedNow(id)); }
function toggleAccessCheckedNow(id) {
  if (isSessionReadOnly() || !currentSession) return;
  const cur = new Set(currentSession.accessChecked || []);
  if (cur.has(id)) cur.delete(id); else cur.add(id);
  currentSession.accessChecked = normalizeAccessChecked([...cur]);
  markAuditFormDirty();
  renderParameterCards();
}

function updateParameterScore(paramId, rawVal) {
  if (isSessionReadOnly() || !currentSession) return;
  const paramDef = PARAMETERS.find(p => p.id === paramId);
  if (!paramDef) return;
  if (paramId === 'personal_safety') {
    // Programmatic path: set eyes-on-street; keep any lighting choice already made.
    if (!currentSession.safetyDetail) currentSession.safetyDetail = { eyes: null, lighting: null };
    if (currentSession.safetyDetail.lighting === null) currentSession.safetyDetail.lighting = 'na';
    updateSafetyDetail('eyes', rawVal);
    return;
  }
  markAuditFormDirty();

  if (rawVal === '' || rawVal === null || rawVal === undefined) {
    currentSession.scores[paramId] = null;
    if (paramId === 'footpath') {
      if (currentSession.noFootpath) currentSession.scores.continuity = null;
      currentSession.widthBandCode = null;
      currentSession.noFootpath = false;
      currentSession.scores.level = computeLevelScore(currentSession.levelDetail);
    }
  } else if (paramId === 'footpath') {
    if (currentSession.pedestrianStreet) return;
    const band = WIDTH_DENSITY_MATRIX.find(b => b.code === String(rawVal) && b.code !== 'pedestrian') || null;
    if (!band) return;
    const wasNone = Boolean(currentSession.noFootpath);
    currentSession.widthBandCode = band.code;
    currentSession.noFootpath = band.code === 'none';
    currentSession.scores.footpath = computeMatrixWidthScore(
      band.code,
      currentSession.density
    );
    // No footpath: continuity is 0. Going back to a real width clears that automatic 0.
    if (currentSession.noFootpath) currentSession.scores.continuity = 0;
    else if (wasNone) currentSession.scores.continuity = null;
    if (!currentSession.noFootpath && currentSession.surfaceUnpaved) { currentSession.surfaceUnpaved = false; currentSession.scores.surface = null; }
    // No footpath: no kerbs or footpath levels to judge, so Level & Step-free is left out of the score
    currentSession.scores.level = currentSession.noFootpath ? null : computeLevelScore(currentSession.levelDetail);
  } else {
    if (paramId === 'continuity' && currentSession.noFootpath) return;
    const levels = getParameterLevels(paramDef, currentSession.density);
    const validScores = levels.map(l => l.score);
    const numericScore = Number(rawVal);
    if (!validScores.includes(numericScore)) return;
    currentSession.scores[paramId] = numericScore;
  }

  renderLiveScoreSummary();
  updateParameterCardHeaderOnly(paramId);
}

function updateParameterNote(paramId, noteText) {
  if (isSessionReadOnly() || !currentSession) return;
  if (!PARAMETERS.some(p => p.id === paramId)) return;
  markAuditFormDirty();
  currentSession.notes[paramId] = String(noteText ?? '');
  updateParameterCardHeaderOnly(paramId);
}

function updateParameterCardHeaderOnly(paramId) {
  const paramDef = PARAMETERS.find(p => p.id === paramId);
  if (!paramDef) return;
  const badgeEl = byId(`param-active-score-${paramId}`);
  const rawScore = currentSession?.scores?.[paramId];
  if (badgeEl) {
    if (hasRecordedScore(rawScore)) {
      const wPts = (Number(rawScore) * paramDef.weight) / 100;
      badgeEl.textContent = `${Number(rawScore)} / 100 (${wPts.toFixed(1)} pts)`;
    } else {
      badgeEl.textContent = 'Unrecorded';
    }
  }
}

function renderFieldAuditView() {
  try {
    if (!currentSession) currentSession = createBlankSession();
    if (trackedAuditSession !== currentSession) {
      trackedAuditSession = currentSession;
      auditFormDirty = false;
    }
    const readOnly = isSessionReadOnly();
    const btnNew = byId('source-btn-new');
    const btnExisting = byId('source-btn-existing');
    const resetBlankBtn = byId('reset-blank-btn');
    const pickerPanel = byId('existing-road-picker-panel');
    const formContainer = byId('audit-rating-form-container');
    const lockedNotice = byId('existing-road-locked-notice');
    const lockedIdLabel = byId('locked-road-id-label');
    const slotBadge = byId('timing-slot-mode-badge');
    const footerHelper = byId('footer-form-helper');

    if (slotBadge) {
      slotBadge.textContent = readOnly ? 'Read-Only' : 'Editable';
    }
    if (footerHelper) {
      footerHelper.textContent = readOnly
        ? 'Your admin session has ended. Sign in again from the account button to save changes to this entry.'
        : '';
    }

    const isEditingEntry = Boolean(currentSession.isEditingSavedEntry);
    const editingBar = byId('editing-entry-bar');
    const editingLabel = byId('editing-entry-label');
    const roadSourceCard = byId('road-source-card');
    if (editingBar) editingBar.classList.toggle('hidden', !isEditingEntry);
    if (editingLabel) {
      editingLabel.textContent = isEditingEntry
        ? `${currentSession.submissionId || ''} · ${currentSession.roadName || 'Road'}`
        : '';
    }
    if (roadSourceCard) roadSourceCard.classList.toggle('hidden', isEditingEntry);
    byId('road-source-toggle')?.classList.toggle('hidden', isEditingEntry);
    renderEditingSiblings();

    if (resetBlankBtn) {
      resetBlankBtn.disabled = readOnly;
      resetBlankBtn.classList.toggle('hidden', isEditingEntry);
    }

    if (roadSourceMode === 'new') {
      showExistingPicker = false;
      if (currentSession.isExistingRoad) {
        currentSession.isExistingRoad = false;
        currentSession.roadId = null;
      }
    } else if (!currentSession.roadName && !currentSession.bypassExistingPicker) {
      showExistingPicker = true;
    }

    if (btnNew) {
      btnNew.className = roadSourceMode === 'new'
        ? 'flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink transition'
        : 'flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg text-xs font-semibold text-audit-slate hover:bg-white/70 transition';
    }
    if (btnExisting) {
      btnExisting.className = roadSourceMode === 'existing'
        ? 'flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink transition'
        : 'flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg text-xs font-semibold text-audit-slate hover:bg-white/70 transition';
    }

    const shouldShowPicker = roadSourceMode === 'existing' && showExistingPicker;
    if (pickerPanel) {
      pickerPanel.classList.toggle('hidden', !shouldShowPicker);
    }

    if (shouldShowPicker) {
      renderExistingRoadPickerList();
      if (formContainer) formContainer.classList.add('hidden');
      if (lockedNotice) lockedNotice.classList.add('hidden');
      return;
    }

    if (formContainer) formContainer.classList.remove('hidden');

    const isLockedExisting = roadSourceMode === 'existing' && Boolean(currentSession.isExistingRoad && currentSession.roadName);
    if (lockedNotice) lockedNotice.classList.toggle('hidden', !isLockedExisting || isEditingEntry);
    const lockedTitleEl = byId('locked-road-badge-title');
    if (lockedTitleEl) {
      lockedTitleEl.textContent = currentSession.isRatingExistingRoad
        ? 'Rating This Road · Road Details Locked'
        : 'Existing Road Selected · Data View';
    }
    if (lockedIdLabel && isLockedExisting && currentSession.roadId) {
      lockedIdLabel.textContent = `(Road #${currentSession.roadId}${readOnly ? ' · Read-Only' : ''})`;
    }

    const lockMeta = Boolean(readOnly || isLockedExisting);
    const roadInput = byId('input-road-name');
    const dateInput = byId('input-audit-date');
    const locInput = byId('input-locality');
    const zoningSelect = byId('select-zoning');
    const densitySelect = byId('select-density');
    const revInput = byId('reviewer-name-input');
    const footerLabel = byId('footer-road-label');

    if (roadInput) {
      roadInput.value = currentSession.roadName || '';
      roadInput.disabled = lockMeta;
    }
    if (dateInput) {
      dateInput.value = currentSession.auditDate || getTodayIsoDate();
      dateInput.max = getTodayIsoDate();
      dateInput.disabled = readOnly;
    }
    if (locInput) {
      locInput.value = currentSession.locality || '';
      locInput.disabled = lockMeta;
      updateLocalityNewNote();
    }
    if (zoningSelect) {
      zoningSelect.value = ZONING_OPTIONS.includes(currentSession.zoning) ? currentSession.zoning : '';
      zoningSelect.disabled = lockMeta;
      renderZoningChips();
    }
    if (densitySelect) {
      densitySelect.value = DENSITY_OPTIONS.includes(currentSession.density) ? currentSession.density : '';
      densitySelect.disabled = lockMeta;
    }
    const roadSizeSelect = byId('select-road-size');
    if (roadSizeSelect) {
      if (roadSizeSelect.options.length < 2) {
        roadSizeSelect.insertAdjacentHTML('beforeend', ROAD_SIZE_OPTIONS.map(o => `<option value="${o.id}">${escapeHtml(o.label)}</option>`).join(''));
      }
      roadSizeSelect.value = ROAD_SIZE_IDS.includes(currentSession.roadSize) ? currentSession.roadSize : '';
      roadSizeSelect.disabled = Boolean(readOnly || (isLockedExisting && currentSession.roadSizeFromRoad));
    }
    renderRoadSidesField();
    if (revInput) {
      // Signed in: the reviewer is the account (new ratings) or the rating's own reviewer (edits), and can't be changed here
      const locked = isSignedIn() && !readOnly;
      if (locked && !isEditingEntry) currentSession.reviewerName = currentUserDisplayName();
      const typedVal = String(currentSession.reviewerName ?? '');
      const hasTyped = typedVal.trim().length > 0;
      revInput.value = typedVal;
      revInput.placeholder = isSignedIn() && !isEditingEntry ? currentUserDisplayName() : sessionAnonymousReviewerName;
      revInput.disabled = readOnly;
      revInput.readOnly = locked;
      revInput.title = locked ? (isEditingEntry ? 'The reviewer of a saved rating stays as it was' : 'Your account name is used as the reviewer') : '';
      revInput.classList.toggle('cursor-not-allowed', locked);
      revInput.classList.toggle('text-audit-slate', locked);
      revInput.classList.toggle('bg-gray-50/80', !hasTyped);
      revInput.classList.toggle('font-medium', !hasTyped);
      revInput.classList.toggle('bg-white', hasTyped);
      revInput.classList.toggle('font-bold', hasTyped);
    }
    if (footerLabel) {
      footerLabel.textContent = (currentSession.roadName || '').trim() || 'this road';
    }

    setSubmitButtonVisualState(isSubmittingAudit ? 'submitting' : 'idle');
    renderTimingSlotButtons();
    renderReviewerCard();
    renderReviewerAccountNudge();
    renderLiveScoreSummary();
    renderActiveContextHeading();
    renderParameterCards();
    syncAuditMapOverlays(true);
    syncWizardWithSession();
  } catch (err) {
    surfaceRuntimeError('Field Audit View', err);
  }
}

function renderTimingSlotButtons() {
  const container = byId('timing-slot-buttons');
  if (!container || !currentSession) return;
  const readOnly = isSessionReadOnly();
  container.innerHTML = TIMING_SLOTS.map(slot => {
    const isSelected = slot.id === currentSession.timingSlot;
    return `
      <button type="button" ${readOnly ? 'disabled' : `onclick="setTimingSlot('${slot.id}')"`}
        class="px-3 py-2 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
          isSelected
            ? 'bg-audit-accentSoft border-2 border-audit-accent text-audit-ink font-extrabold'
            : 'bg-white border-audit-line text-audit-slate font-semibold hover:bg-gray-50'
        } ${readOnly ? 'opacity-60 cursor-not-allowed' : ''}">
        <span class="text-xs sm:text-sm text-audit-ink">${slot.label}</span>
      </button>
    `;
  }).join('');
}

function renderReviewerCard() {
  const container = byId('reviewer-roster-list');
  if (!container || !currentSession) return;
  const subScore = computeSubmissionWeightedScore(currentSession);
  container.innerHTML = `
    <div class="flex items-center justify-between gap-2 p-3 rounded-xl border bg-audit-accentSoft/70 border-audit-accent">
      <div class="flex items-center gap-2 min-w-0">
        <span class="px-2 py-0.5 rounded-md bg-audit-ink text-audit-accent text-[11px] font-bold shrink-0">Review ID</span>
        <span class="text-xs font-semibold text-audit-ink truncate tabular-nums">${escapeHtml(currentSession.submissionId)}</span>
      </div>
      <span class="text-xs font-bold text-audit-ink tabular-nums shrink-0">${formatScoreDisplay(subScore)}</span>
    </div>
  `;
}

// Top of the Rate tab: why to sign in, before someone starts filling in the form.
let rateSigninReturn = false;   // came from this banner: go back to the form after signing in
let rateSigninCollapsed = false; // "Not now" shrinks it to one line for this visit
function goSignInFromRate(tab) {
  rateSigninReturn = true;
  switchView('account');
  setTimeout(() => { try { setAccountAuthTab(tab); } catch (_) {} }, 0);
}
function collapseRateSignin() { rateSigninCollapsed = true; renderRateSigninBanner(); }
function renderRateSigninBanner() {
  const el = byId('rate-signin-banner');
  if (!el) return;
  if (isSignedIn() || currentSession?.isEditingSavedEntry) { el.innerHTML = ''; el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  if (rateSigninCollapsed) {
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-audit-line bg-white px-4 py-2.5 text-xs text-audit-slate shadow-xs">
        <span>Rating without an account. It won't count toward a dashboard or the leaderboard.</span>
        <button type="button" onclick="goSignInFromRate('signin')" class="font-extrabold text-audit-ink underline">Sign in</button>
      </div>`;
    return;
  }
  const ICONS = {
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"></path>',
    trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"></path><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"></path>',
    medal: '<circle cx="12" cy="15" r="5"></circle><path d="M8.5 11 6 3h4l2 5 2-5h4l-2.5 8"></path><path d="m12 13 .9 1.6 1.8.3-1.3 1.2.3 1.8-1.7-.9-1.7.9.3-1.8-1.3-1.2 1.8-.3z" fill="currentColor" stroke="none"></path>'
  };
  const perk = (icon, title, sub) => `
    <li class="flex items-center gap-3 rounded-xl bg-white/[0.06] border border-white/10 px-3 py-2.5 sm:py-3">
      <span class="w-9 h-9 rounded-full bg-audit-accent text-audit-ink flex items-center justify-center shrink-0" aria-hidden="true">
        <svg class="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[icon]}</svg>
      </span>
      <span class="min-w-0">
        <span class="block text-sm font-extrabold leading-tight">${title}</span>
        <span class="block text-[11px] text-gray-300 leading-snug mt-0.5">${sub}</span>
      </span>
    </li>`;
  el.innerHTML = `
    <section class="relative bg-audit-ink text-white rounded-2xl p-4 sm:p-5" aria-labelledby="rate-signin-title">
      <button type="button" onclick="collapseRateSignin()" aria-label="Continue without an account" title="Continue without an account"
        class="absolute top-3 right-3 w-8 h-8 rounded-full border border-white/30 bg-white/10 text-white flex items-center justify-center hover:bg-white hover:text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent transition">
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"></path></svg>
      </button>
      <h2 id="rate-signin-title" class="text-base sm:text-lg font-extrabold pr-10 mb-3">Benefits of signing in</h2>
      <div class="flex flex-col lg:flex-row lg:items-stretch gap-3 lg:gap-5">
        <ul class="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-3">
          ${perk('chart', 'Track your contributions', 'Roads, junctions and kilometres you have rated')}
          ${perk('trophy', 'Climb the leaderboard', 'See where you rank among contributors')}
          ${perk('medal', 'Earn milestones and certificates', 'Badges as you go, and a certificate to share')}
        </ul>
        <div class="flex flex-col justify-center gap-2 lg:w-52 shrink-0">
          <div class="grid grid-cols-2 lg:grid-cols-1 gap-2">
            <button type="button" onclick="goSignInFromRate('signin')" class="px-4 py-2.5 rounded-xl text-sm font-extrabold bg-audit-accent text-audit-ink hover:brightness-95 transition">Sign in</button>
            <button type="button" onclick="goSignInFromRate('signup')" class="px-4 py-2.5 rounded-xl text-sm font-extrabold bg-white/10 text-white border border-white/25 hover:bg-white/20 transition">Create account</button>
          </div>
          <button type="button" onclick="collapseRateSignin()" class="text-xs font-bold text-gray-300 underline hover:text-white">Continue without an account</button>
        </div>
      </div>
    </section>`;
}

// Small note under the reviewer name: signed in -> counts toward dashboard; signed out -> optional nudge.
function renderReviewerAccountNudge() {
  renderRateSigninBanner();
  const el = byId('reviewer-account-nudge');
  if (!el) return;
  if (currentSession?.isEditingSavedEntry) {
    el.innerHTML = '';
    return;
  }
  if (isSignedIn()) {
    el.innerHTML = `
      <div class="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-950">
        <span class="inline-block w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
        <span>Signed in as <strong>${escapeHtml(currentUserDisplayName())}</strong>. This audit will count toward your contributions.</span>
      </div>`;
  } else {
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-audit-line bg-gray-50 px-3 py-2 text-[11px] text-audit-slate">
        <span>No account needed to submit. Sign in to track roads and kilometres you review.</span>
        <button type="button" onclick="switchView('account')" class="font-extrabold text-audit-ink underline">Sign in / Sign up</button>
      </div>`;
  }
}

function renderActiveContextHeading() {
  const headingEl = byId('active-context-heading');
  const oneSide = currentSession?.sideMode === 'one' && SIDE_CHIP[currentSession.side];
  if (headingEl) headingEl.textContent = oneSide
    ? `Rate ${SIDE_CHIP[currentSession.side].toLowerCase()}${currentSession.sideRole === 'other' ? ' (opposite side)' : ''}`
    : 'Rate the road';
  renderRatingSideBanner();
  const progressEl = byId('rating-progress-label');
  if (progressEl) {
    const done = PARAMETERS.filter(p => hasRecordedScore(currentSession?.scores?.[p.id])).length;
    progressEl.textContent = `${done} of ${PARAMETERS.length} scored`;
  }
}

// Rate step: say plainly which footpath is being rated, with the traffic direction beside it
function renderRatingSideBanner() {
  const box = byId('rating-side-banner');
  const s = currentSession;
  if (!box) return;
  if (!s || !s.sidesAnswered || !s.sideMode) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const change = isSessionReadOnly() || s.sideRole === 'other' ? '' : `<button type="button" onclick="wizardJump(2)" class="text-xs font-bold text-audit-ink underline shrink-0">Change</button>`;
  if (s.sideMode !== 'one' || !SIDE_CHIP[s.side]) {
    box.innerHTML = `<div class="flex items-center justify-between gap-3 rounded-xl border border-audit-line bg-white px-3.5 py-2.5">
        <span class="text-sm text-audit-slate"><strong class="text-audit-ink">Rating both footpaths together</strong> — you said both sides are similar.</span>${change}</div>`;
    return;
  }
  const pts = getCurrentPathPoints();
  const pair = pts.length >= 2 ? routeSidePair(pts) : null;
  const left = pair ? leftSideCode(pts, pair) : null;
  const hand = left ? (left === s.side ? 'your left' : 'your right') : '';
  const a = shortPlace(s.startName, 40), b = shortPlace(s.stopName, 40);
  const walk = a && b ? `walking from <strong>A</strong> ${escapeHtml(a)} to <strong>B</strong> ${escapeHtml(b)}` : 'walking from A to B';
  const diagram = pair ? sideDiagramSvg(pts, pair, s.side, true, { start: s.startName, stop: s.stopName }) : '';
  box.innerHTML = `<div class="rounded-2xl border-2 border-audit-ink bg-audit-accent/15 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
      <div class="flex-1 min-w-0 space-y-1.5">
        <div class="flex items-start justify-between gap-3">
          <div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-ink">${s.sideRole === 'other' ? 'Now rating the opposite side' : 'You are rating one side only'}</div>
          ${change}
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-lg sm:text-xl font-extrabold text-audit-ink leading-tight">${escapeHtml(SIDE_CHIP[s.side])}</span>
          ${hand ? `<span class="px-2 py-0.5 rounded-full bg-audit-ink text-audit-accent text-[11px] font-extrabold">On ${hand}</span>` : ''}
        </div>
        <p class="text-xs text-audit-slate">${hand ? `It's on ${hand} when ${walk}.` : `${walk}.`} Rate only this side, not the other side of the road.</p>
      </div>
      ${diagram ? `<div class="w-full max-w-[17rem] mx-auto sm:mx-0 sm:w-80 sm:max-w-none shrink-0 rounded-xl bg-white border border-audit-line p-1 [&_svg]:max-w-none">${diagram}</div>` : ''}
    </div>`;
}

function renderLiveScoreSummary() {
  const container = byId('live-score-summary');
  if (!container || !currentSession) return;
  const subScore = computeSubmissionWeightedScore(currentSession);
  const recordedCount = PARAMETERS.filter(p => hasRecordedScore(currentSession.scores?.[p.id])).length;
  const activeSlotObj = TIMING_SLOTS.find(s => s.id === currentSession.timingSlot) || TIMING_SLOTS[2];

  const existingSeg = currentSession.roadId
    ? (allSegments || []).find(s => Number(s.roadId) === Number(currentSession.roadId))
    : null;
  const existingMedian = existingSeg ? existingSeg.overallMedian : null;

  container.innerHTML = `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 flex items-center justify-between gap-3">
      <div>
        <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted">This Submission (${escapeHtml(activeSlotObj.label)})</div>
        <div class="text-2xl font-extrabold text-audit-ink tabular-nums mt-0.5">
          ${formatScoreDisplay(subScore)} <span class="text-xs font-semibold text-audit-muted">${hasRecordedScore(subScore) ? '/ 100' : 'Unrecorded'}</span>
        </div>
        <div class="text-[11px] text-audit-muted mt-0.5 tabular-nums">${recordedCount} / ${PARAMETERS.length} parameters scored</div>
      </div>
    </div>

    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 flex items-center justify-between gap-3">
      <div>
        <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted">Current Road Median Score</div>
        <div class="text-2xl font-extrabold text-audit-ink tabular-nums mt-0.5">
          ${formatScoreDisplay(existingMedian)} <span class="text-xs font-semibold text-audit-muted">${hasRecordedScore(existingMedian) ? '/ 100' : 'New Road'}</span>
        </div>
        <div class="text-[11px] text-audit-muted mt-0.5 tabular-nums">${existingSeg ? `${existingSeg.submissionCount} recorded submission(s)` : 'Will assign next Road ID'}</div>
      </div>
    </div>

    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 flex items-center justify-between gap-3">
      <div>
        <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted">Zoning &amp; Density</div>
        <div class="text-base font-extrabold text-audit-ink mt-1 flex flex-wrap items-center gap-2">
          ${zoningBadgeHtml(normalizeZoningValue(currentSession.zoning))}<span>${escapeHtml(normalizeDensityValue(currentSession.density))}${currentSession.roadSize ? ` · ${escapeHtml(roadSizeShort(currentSession.roadSize))}` : ''}</span>
        </div>
        <div class="text-[11px] text-audit-muted mt-0.5 tabular-nums">${activeSlotObj.label} · ${currentSession.auditDate || getTodayIsoDate()}</div>
      </div>
    </div>
  `;
}

// One tappable option (used for every parameter level, width band and eyes-on-street level)
function paramOptionButton({ on, disabled, onclick, score, title, hint }) {
  const col = score === null || score === undefined ? '#9CA3AF' : scoreToColorHex(Number(score));
  // Hovering (or tabbing to) an answer shows what it means, using the same pop-up as the zoning hints
  const hintAttrs = hint ? `data-zhint="${escapeAttr(hint)}" aria-description="${escapeAttr(hint)}" onmouseenter="showZoningHint(this)" onmouseleave="hideZoningHint(this)" onfocus="showZoningHint(this)" onblur="hideZoningHint(this)"` : '';
  return `<button type="button" role="radio" aria-checked="${on ? 'true' : 'false'}" ${disabled ? 'disabled' : ''} onclick="hideZoningHint(); ${onclick}" ${hintAttrs}
      class="param-opt w-full flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-50 disabled:cursor-not-allowed ${on ? 'border-audit-ink bg-audit-accentSoft ring-1 ring-audit-ink' : 'border-gray-200 bg-white hover:border-gray-400 hover:bg-gray-50'}">
      <span aria-hidden="true" class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${col}"></span>
      <span class="flex-1 min-w-0 text-[13px] font-semibold text-audit-ink leading-snug">${escapeHtml(title)}</span>
      ${score === null || score === undefined ? '' : `<span class="text-xs font-extrabold tabular-nums shrink-0" style="color:${col}">${Number(score)}</span>`}
    </button>`;
}

function stripLevelNumber(title) { return String(title || '').replace(/^\s*\d+(\.\d+)?\s*·\s*/, ''); }

// After a pick the cards re-render (a finished card shrinks to one line), which made the page jump.
// Keep the card where it was on screen; once it is finished, glide to the next unfinished card.
function cardTopNow(cardId) { const el = byId(cardId); return el ? el.getBoundingClientRect().top : null; }
function settleAfterPick(cardId, beforeTop, advance, stepperId) {
  const el = byId(cardId);
  if (!el) return;
  const sc = scrollParentOf(el);
  const scrollByPx = (dy, smooth) => {
    if (Math.abs(dy) < 1) return;
    if (sc === window) window.scrollBy({ top: dy, behavior: smooth ? 'smooth' : 'instant' });
    else sc.scrollBy({ top: dy, behavior: smooth ? 'smooth' : 'instant' });
  };
  if (beforeTop !== null) scrollByPx(el.getBoundingClientRect().top - beforeTop, false);
  if (!advance) return;
  let next = el.nextElementSibling;
  while (next && (next.dataset.done === '1' || next.offsetParent === null)) next = next.nextElementSibling;
  if (!next) return;
  const stepper = byId(stepperId);
  // The step bar sticks to the top once the page scrolls, so leave room for its height
  const barH = stepper && stepper.offsetParent !== null ? stepper.offsetHeight : 0;
  const scTop = sc === window ? 0 : sc.getBoundingClientRect().top;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  scrollByPx(next.getBoundingClientRect().top - scTop - barH - 10, !reduce);
  const first = next.querySelector('[role=radio], button');
  if (first) try { first.focus({ preventScroll: true }); } catch (_) {}
}
function withParamFlow(paramId, fn) {
  const cardId = `param-card-${paramId}`;
  const before = cardTopNow(cardId);
  fn();
  settleAfterPick(cardId, before, isParamDone(paramId) && !paramExpanded.has(paramId), 'wizard-stepper');
}

// Surface with no footpath: the road edge may be bare soil or gravel rather than paving
const UNPAVED_EDGE = { score: 25, title: 'Unpaved edge: soil or gravel', criteria: 'No paving at the road edge: bare soil or gravel, dusty in the dry season and muddy in the rain.' };
function pickSurfaceUnpaved() {
  withParamFlow('surface', () => {
    if (isSessionReadOnly() || !currentSession || !currentSession.noFootpath) return;
    markAuditFormDirty();
    currentSession.surfaceUnpaved = true;
    currentSession.scores.surface = UNPAVED_EDGE.score;
    paramExpanded.delete('surface');
    renderLiveScoreSummary();
    renderParameterCards();
  });
}
function pickParamLevel(paramId, value) {
  if (paramId === 'surface' && currentSession) currentSession.surfaceUnpaved = false;
  withParamFlow(paramId, () => pickParamLevelNow(paramId, value));
}
function pickParamLevelNow(paramId, value) {
  if (isSessionReadOnly() || !currentSession) return;
  if (paramId === 'personal_safety') updateSafetyDetail('eyes', value);
  else if (paramId === 'intersection') updateCrossingDetail('across', value);
  else updateParameterScore(paramId, value);
  if (isParamDone(paramId)) paramExpanded.delete(paramId);
  renderParameterCards();
}
function pickSafetyLighting(id) {
  withParamFlow('personal_safety', () => {
    updateSafetyDetail('lighting', id);
    if (isParamDone('personal_safety')) { paramExpanded.delete('personal_safety'); renderParameterCards(); }
  });
}
function pickCrossingAlong(id) { withParamFlow('intersection', () => pickCrossingAlongNow(id)); }
function pickCrossingAlongNow(id) {
  updateCrossingDetail('along', id);
  if (isParamDone('intersection')) paramExpanded.delete('intersection');
  renderParameterCards();
}
function expandParam(paramId) {
  paramExpanded.add(paramId);
  renderParameterCards();
  setTimeout(() => byId(`param-card-${paramId}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
}
function openParamNote(paramId) {
  paramNotesOpen.add(paramId);
  renderParameterCards();
  setTimeout(() => byId(`prompt-note-${paramId}`)?.focus(), 30);
}

function isParamDone(paramId) {
  if (!currentSession) return false;
  if (paramId === 'personal_safety') {
    const d = currentSession.safetyDetail || {};
    return d.eyes !== null && d.eyes !== undefined && d.lighting !== null && d.lighting !== undefined;
  }
  if (paramId === 'level') {
    if (currentSession.noFootpath) return true;  // not asked without a footpath
    const d = currentSession.levelDetail || {};
    return Boolean(d.ramps && d.path);
  }
  if (paramId === 'accessibility') {
    const d = currentSession.accessDetail || {};
    if (d.legacy !== undefined && !d.move && !d.sight) return hasRecordedScore(d.legacy);
    return Boolean(d.move && d.sight);
  }
  if (paramId === 'shade') {
    const d = currentSession.shadeDetail || {};
    if (d.legacy !== undefined && !d.shade && !d.rest) return hasRecordedScore(d.legacy);
    return Boolean(d.shade && d.rest);
  }
  if (paramId === 'intersection') {
    const d = currentSession.crossingDetail || {};
    return d.across !== null && d.across !== undefined && d.along !== null && d.along !== undefined;
  }
  return hasRecordedScore(currentSession.scores?.[paramId]);
}

// Where people cross on the rated stretch. Optional; tells the reviewer what to look at when the
// stretch has no junction, and is saved with the rating for later analysis.
const CROSSING_WHERE = [
  { id: 'junction', label: 'At a junction',
    tip: 'Rate the crossings at the junction(s) on this stretch, including turning traffic.' },
  { id: 'midblock', label: 'Mid-block, between junctions',
    tip: 'No junction here: rate the mid-block crossings. Look for a zebra, signal or raised crossing, a refuge in the divider, and whether drivers stop. If people cross wherever they can, through divider gaps or between parked cars, score it low.' },
  { id: 'both', label: 'Both',
    tip: 'Rate the junction crossings and the mid-block ones together. If one is much worse, lean towards the worse one.' },
  { id: 'none', label: 'No crossing on this stretch',
    tip: 'No marked crossing anywhere on this stretch: people cross through traffic or walk far to the next junction. This usually scores 0 or 25.' }
];
function crossingWhereLabel(id) { return (CROSSING_WHERE.find(o => o.id === id) || {}).label || ''; }
function pickCrossingWhere(id) { withParamFlow('intersection', () => pickCrossingWhereNow(id)); }
function pickCrossingWhereNow(id) {
  if (!currentSession || isSessionReadOnly()) return;
  currentSession.crossingWhere = currentSession.crossingWhere === id ? null : id;
  markAuditFormDirty();
  renderParameterCards();
}
function crossingWhereHtml() {
  const cur = currentSession?.crossingWhere || null;
  const opt = CROSSING_WHERE.find(o => o.id === cur);
  return `<div class="rounded-xl border border-gray-200 bg-gray-50 p-3 mb-3">
      <div class="text-xs font-extrabold text-audit-ink mb-2">Where do people cross on this stretch? <span class="font-medium text-audit-muted">(optional)</span></div>
      <div role="radiogroup" aria-label="Where do people cross on this stretch?" class="flex flex-wrap gap-1.5">
        ${CROSSING_WHERE.map(o => `<button type="button" role="radio" aria-checked="${o.id === cur}" onclick="pickCrossingWhere('${o.id}')"
          class="px-3 py-1.5 rounded-full text-xs font-bold border transition ${o.id === cur ? 'bg-audit-ink text-audit-accent border-audit-ink' : 'bg-white text-audit-slate border-gray-300 hover:border-audit-ink'}">${escapeHtml(o.label)}</button>`).join('')}
      </div>
      ${opt ? `<p class="text-[11px] leading-relaxed text-audit-slate mt-2">${escapeHtml(opt.tip)}</p>` : ''}
    </div>`;
}

function renderParameterCards() {
  const container = byId('parameters-list');
  if (!container || !currentSession) return;
  const readOnly = isSessionReadOnly();
  const hasDensityChoice = DENSITY_OPTIONS.includes(currentSession.density);
  const activeDensity = normalizeDensityValue(currentSession.density);
  const noFootpath = Boolean(currentSession.noFootpath);
  const pedestrianStreet = Boolean(currentSession.pedestrianStreet);
  const PED_NOTES = {
    intersection: 'Pedestrian street: rate the crossings where this street meets roads with traffic, at its ends and side streets.',
    continuity: 'Pedestrian street: rate obstacles across the whole street, such as vendors, parked bikes or stalls.',
    surface: 'Pedestrian street: rate the surface of the street itself.',
    accessibility: 'Pedestrian street: rate how easy the whole street is for wheelchairs, prams and walking aids.'
  };

  container.innerHTML = PARAMETERS.map((paramDef, idx) => {
    const id = paramDef.id;
    const isWidthParam = id === 'footpath';
    const isSafetyParam = id === 'personal_safety';
    const levels = getParameterLevels(paramDef, activeDensity);
    const rawScore = currentSession.scores?.[id];
    const hasScore = hasRecordedScore(rawScore);
    const noteVal = currentSession.notes?.[id] || '';
    const lockedByNoFootpath = noFootpath && (id === 'continuity' || id === 'level');
    const lockedByPedestrian = isWidthParam && pedestrianStreet;
    const locked = lockedByNoFootpath || lockedByPedestrian;
    const done = isParamDone(id) || locked;
    const activeBandCode = isWidthParam
      ? (currentSession.widthBandCode || (hasScore ? inferWidthBandCodeFromScore(Number(rawScore), activeDensity) : ''))
      : '';
    const safetyDetail = isSafetyParam ? (currentSession.safetyDetail || { eyes: null, lighting: null }) : null;
    const col = hasScore ? scoreToColorHex(Number(rawScore)) : '#9CA3AF';

    // What was chosen, in a few words
    let chosen = '';
    if (lockedByPedestrian) chosen = 'Pedestrian-only street (set by Road size)';
    else if (lockedByNoFootpath) chosen = id === 'level' ? 'Not asked: no footpath or kerbs (set by Footpath width)' : 'No footpath (set by Footpath width)';
    else if (isWidthParam && activeBandCode) chosen = (WIDTH_DENSITY_MATRIX.find(b => b.code === activeBandCode) || {}).fullLabel || '';
    else if (isSafetyParam && done) {
      const eyes = levels.find(l => l.score === safetyDetail.eyes);
      const light = SAFETY_LIGHTING_OPTIONS.find(o => o.id === safetyDetail.lighting);
      chosen = `Lighting: ${light ? light.label : '—'} · Eyes on street: ${eyes ? stripLevelNumber(eyes.title) : '—'}`;
    } else if (hasScore) chosen = stripLevelNumber((levels.find(l => l.score === Number(rawScore)) || {}).title || '');
    if (id === 'surface' && noFootpath && currentSession.surfaceUnpaved && hasScore) chosen = UNPAVED_EDGE.title;
    if (id === 'level' && done && !lockedByNoFootpath) {
      const ld = currentSession.levelDetail || {};
      const r = LEVEL_RAMP_OPTIONS.find(o => o.id === ld.ramps), pth = LEVEL_PATH_OPTIONS.find(o => o.id === ld.path);
      if (r && pth) chosen = `On the footpath: ${pth.label} · At crossings: ${r.label}`;
    }
    if (id === 'accessibility' && done) {
      const ad = currentSession.accessDetail || {};
      const a = ACCESS_MOVE_OPTIONS.find(o => o.id === ad.move), b = ACCESS_SIGHT_OPTIONS.find(o => o.id === ad.sight);
      if (a && b) chosen = `On wheels: ${a.label} · Low or no sight: ${b.label}`;
    }
    if (id === 'shade' && done) {
      const sd = currentSession.shadeDetail || {};
      const sh = SHADE_PART_OPTIONS.find(o => o.id === sd.shade), re = REST_PART_OPTIONS.find(o => o.id === sd.rest);
      if (sh && re) chosen = `Shade: ${sh.label} · Places to rest: ${re.label}`;
    }
    if (id === 'intersection' && done) {
      const cd = currentSession.crossingDetail || {};
      const ac = levels.find(l => l.score === cd.across);
      const al = CROSSING_ALONG_OPTIONS.find(o => o.id === cd.along);
      chosen = `Across: ${ac ? stripLevelNumber(ac.title) : '—'} · Along: ${al ? al.label : '—'}${currentSession.crossingWhere ? ` · ${crossingWhereLabel(currentSession.crossingWhere)}` : ''}`;
    }

    const noteBlock = (() => {
      if (readOnly) return noteVal ? `<p class="text-xs text-audit-slate bg-gray-50 rounded-lg px-3 py-2 mt-2"><span class="font-bold">Note:</span> ${escapeHtml(noteVal)}</p>` : '';
      if (!paramNotesOpen.has(id)) {
        return `<button type="button" onclick="openParamNote('${id}')" class="mt-3 text-xs font-bold text-audit-slate hover:text-audit-ink underline decoration-gray-300 underline-offset-4">+ Add a note</button>`;
      }
      return `<div class="mt-3">
          <label for="prompt-note-${id}" class="block text-[11px] font-bold uppercase tracking-wider text-audit-slate mb-1">${escapeHtml(paramDef.textFieldLabel)} <span class="normal-case font-medium text-audit-muted">(optional)</span></label>
          <textarea id="prompt-note-${id}" rows="2" maxlength="400" placeholder="${escapeHtml(paramDef.textFieldPlaceholder)}"
            oninput="updateParameterNote('${id}', this.value)"
            class="w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-audit-ink placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-audit-accent focus:border-audit-accent">${escapeHtml(noteVal)}</textarea>
        </div>`;
    })();

    // ---- Finished: one line with a tick ----
    if ((done && !paramExpanded.has(id)) || readOnly) {
      return `
      <article id="param-card-${id}" data-done="${done ? '1' : '0'}" class="bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3">
        <div class="flex items-center gap-3">
          <span class="w-7 h-7 rounded-full ${done ? 'bg-emerald-600 text-white' : 'bg-gray-100 text-audit-slate'} flex items-center justify-center shrink-0 text-xs font-extrabold">
            ${done ? '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"></path></svg>' : idx + 1}
          </span>
          <div class="flex-1 min-w-0">
            <div class="text-sm font-bold text-audit-ink">${escapeHtml(paramDef.name)} <span class="text-[11px] font-semibold text-audit-muted">${paramDef.weight}%</span></div>
            <div class="text-xs text-audit-muted truncate">${escapeHtml(chosen || 'Not rated')}${!readOnly && noteVal ? ' · note added' : ''}</div>
          </div>
          <span class="text-base font-extrabold tabular-nums shrink-0" style="color:${col}">${hasScore ? Number(rawScore) : '—'}</span>
          ${!readOnly && !locked ? `<button type="button" onclick="expandParam('${id}')" class="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-bold text-audit-slate bg-gray-100 hover:bg-gray-200">Change</button>` : ''}
        </div>
        ${readOnly ? noteBlock : ''}
      </article>`;
    }

    // ---- Open: tap a level ----
    const contextNote = noFootpath && (id === 'surface' || id === 'accessibility')
      ? `<p class="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2">No footpath here: ${id === 'surface' ? 'rate the surface at the edge of the road, where people actually walk.' : (id === 'level' ? 'rate the road edge where people actually walk, and the ramps where they cross.' : 'rate how usable the road edge is for wheelchairs, prams and walking aids.')}</p>`
      : (pedestrianStreet && PED_NOTES[id] ? `<p class="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 mb-2">${PED_NOTES[id]}</p>` : '');

    let optionsHtml = '';
    let explain = '';
    const isCrossingParam = id === 'intersection';
    const crossingDetail = isCrossingParam ? (currentSession.crossingDetail || { across: null, along: null }) : null;
    const crossingPrefix = '';
    if (id === 'level') {
      const ld = currentSession.levelDetail || { ramps: null, path: null };
      const needPath = !!ld.ramps && !ld.path, needRamps = !!ld.path && !ld.ramps;
      const head = (num, label, sub, done, needed) => `<div class="mb-2">
          <div class="flex items-center gap-2">
            <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${done ? 'bg-emerald-600 text-white' : 'bg-audit-ink text-audit-accent'}">${done ? '✓' : num}</span>
            <span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${label}</span>
            ${needed ? '<span class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5">Still to pick</span>' : ''}
          </div>
          <p class="text-[11px] text-audit-muted mt-1 ml-7">${sub}</p>
        </div>`;
      const group = (field, list, cur, label) => `<div role="radiogroup" aria-label="${label}" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${list.map(o => paramOptionButton({
          on: cur === o.id, disabled: false, onclick: `pickLevelPart('${field}', '${o.id}')`, score: o.score, title: o.label, hint: o.criteria })).join('')}</div>`;
      const rSel = LEVEL_RAMP_OPTIONS.find(o => o.id === ld.ramps), pSel = LEVEL_PATH_OPTIONS.find(o => o.id === ld.path);
      optionsHtml = `
        <div class="rounded-xl border ${needPath ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3 mb-3">
          ${head('1', 'On the footpath', 'Steps, high edges, and dips or property ramp obstructions at property entrances while walking along.', !!ld.path, needPath)}
          ${group('path', LEVEL_PATH_OPTIONS, ld.path, 'On the footpath')}
          ${pSel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(pSel.criteria)}</p>` : ''}
        </div>
        <div class="rounded-xl border ${needRamps ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3">
          ${head('2', 'At crossings', 'Where you cross a road, side street or entrance: is there a kerb ramp, and can you actually use it?', !!ld.ramps, needRamps)}
          ${group('ramps', LEVEL_RAMP_OPTIONS, ld.ramps, 'At crossings')}
          ${rSel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(rSel.criteria)}</p>` : ''}
        </div>`;
      if (!ld.ramps && !ld.path) explain = 'Pick both. The score is the average of the two.';
      else if (!ld.path) explain = 'Now pick on the footpath, at the top of this card.';
      else if (!ld.ramps) explain = 'Now pick at crossings.';
    } else if (id === 'accessibility') {
      const ad = currentSession.accessDetail || { move: null, sight: null };
      const legacyOnly = ad.legacy !== undefined && !ad.move && !ad.sight;
      const needSight = !!ad.move && !ad.sight, needMove = !!ad.sight && !ad.move;
      const head = (num, label, sub, done, needed) => `<div class="mb-2">
          <div class="flex items-center gap-2">
            <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${done ? 'bg-emerald-600 text-white' : 'bg-audit-ink text-audit-accent'}">${done ? '✓' : num}</span>
            <span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${label}</span>
            ${needed ? '<span class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5">Still to pick</span>' : ''}
          </div>
          <p class="text-[11px] text-audit-muted mt-1 ml-7">${sub}</p>
        </div>`;
      const group = (field, list, cur, label) => `<div role="radiogroup" aria-label="${label}" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${list.map(o => paramOptionButton({
          on: cur === o.id, disabled: false, onclick: `pickAccessPart('${field}', '${o.id}')`, score: o.score, title: o.label, hint: o.criteria })).join('')}</div>`;
      const aSel = ACCESS_MOVE_OPTIONS.find(o => o.id === ad.move), bSel = ACCESS_SIGHT_OPTIONS.find(o => o.id === ad.sight);
      const checked = new Set(currentSession.accessChecked || []);
      optionsHtml = `
        ${legacyOnly ? `<p class="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2">Rated before accessibility was split into two parts (score ${ad.legacy}). Pick both parts to re-rate.</p>` : ''}
        <details class="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 mb-3">
          <summary class="cursor-pointer text-xs font-extrabold text-audit-ink">What to look for</summary>
          <ul class="mt-2 space-y-1 text-[11px] text-audit-slate list-disc pl-4">${ACCESS_WATCH.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
          <p class="mt-2 text-[11px] text-audit-muted">Steps and kerb ramps are rated under Level &amp; Step-free. Here, rate whether there is room for a wheelchair or walking aid, and what helps people with little or no sight.</p>
        </details>
        <div class="rounded-xl border ${needMove ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3 mb-3">
          ${head('1', 'On wheels or with a walking aid', 'Room for wheelchairs, prams, walkers and walking sticks: width, gaps between bollards and sideways tilt.', !!ad.move, needMove)}
          ${group('move', ACCESS_MOVE_OPTIONS, ad.move, 'On wheels or with a walking aid')}
          ${aSel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(aSel.criteria)}</p>` : ''}
        </div>
        <div class="rounded-xl border ${needSight ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3 mb-3">
          ${head('2', 'With little or no sight', 'Blind and low-vision walkers, with or without a cane.', !!ad.sight, needSight)}
          ${group('sight', ACCESS_SIGHT_OPTIONS, ad.sight, 'With little or no sight')}
          ${bSel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(bSel.criteria)}</p>` : ''}
        </div>
        <div class="rounded-xl border border-gray-200 bg-gray-50 p-3">
          <div class="text-xs font-extrabold text-audit-ink mb-2">Who did you check for? <span class="font-medium text-audit-muted">(optional, pick any)</span></div>
          <div role="group" aria-label="Who did you check for?" class="flex flex-wrap gap-1.5">
            ${ACCESS_CHECKED.map(o => `<button type="button" aria-pressed="${checked.has(o.id)}" onclick="toggleAccessChecked('${o.id}')"
              class="px-3 py-1.5 rounded-full text-xs font-bold border transition ${checked.has(o.id) ? 'bg-audit-ink text-audit-accent border-audit-ink' : 'bg-white text-audit-slate border-gray-300 hover:border-audit-ink'}">${checked.has(o.id) ? '✓ ' : ''}${escapeHtml(o.label)}</button>`).join('')}
          </div>
          <p class="text-[11px] text-audit-muted mt-2">This doesn't change the score. It shows which kinds of access have been checked.</p>
        </div>`;
      if (!ad.move && !ad.sight) explain = legacyOnly ? '' : 'Pick both. The score is the average of the two.';
      else if (!ad.move) explain = 'Now pick on wheels or with a walking aid, at the top of this card.';
      else if (!ad.sight) explain = 'Now pick with little or no sight.';
    } else if (id === 'shade') {
      const sd = currentSession.shadeDetail || { shade: null, rest: null };
      const legacyOnly = sd.legacy !== undefined && !sd.shade && !sd.rest;
      const needRest = !!sd.shade && !sd.rest, needShade = !!sd.rest && !sd.shade;
      const head = (num, label, done, needed) => `<div class="flex items-center gap-2 mb-2">
          <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${done ? 'bg-emerald-600 text-white' : 'bg-audit-ink text-audit-accent'}">${done ? '✓' : num}</span>
          <span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${label}</span>
          ${needed ? '<span class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5">Still to pick</span>' : ''}
        </div>`;
      const group = (field, list, cur, label) => `<div role="radiogroup" aria-label="${label}" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${list.map(o => paramOptionButton({
          on: cur === o.id, disabled: false, onclick: `pickShadePart('${field}', '${o.id}')`, score: o.score, title: o.label, hint: o.criteria })).join('')}</div>`;
      const shSel = SHADE_PART_OPTIONS.find(o => o.id === sd.shade), reSel = REST_PART_OPTIONS.find(o => o.id === sd.rest);
      optionsHtml = `
        ${legacyOnly ? `<p class="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2">Rated before shade and seating were split (score ${sd.legacy}). Pick both parts to re-rate.</p>` : ''}
        <div class="rounded-xl border ${needShade ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3 mb-3">
          ${head('1', 'Shade', !!sd.shade, needShade)}
          ${group('shade', SHADE_PART_OPTIONS, sd.shade, 'Shade')}
          ${shSel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(shSel.criteria)}</p>` : ''}
        </div>
        <div class="rounded-xl border ${needRest ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3">
          ${head('2', 'Places to rest', !!sd.rest, needRest)}
          ${group('rest', REST_PART_OPTIONS, sd.rest, 'Places to rest')}
          ${reSel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(reSel.criteria)}</p>` : ''}
        </div>`;
      if (!sd.shade && !sd.rest) explain = legacyOnly ? '' : 'Pick both. The score is the average of the two.';
      else if (!sd.shade) explain = 'Now pick shade, at the top of this card.';
      else if (!sd.rest) explain = 'Now pick places to rest.';
    } else if (isCrossingParam) {
      const needAlong = crossingDetail.across !== null && !crossingDetail.along;
      const needAcross = !!crossingDetail.along && crossingDetail.across === null;
      const subHead = (num, label, sub, done, needed) => `<div class="mb-2">
          <div class="flex items-center gap-2">
            <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${done ? 'bg-emerald-600 text-white' : 'bg-audit-ink text-audit-accent'}">${done ? '✓' : num}</span>
            <span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${label}</span>
            ${needed ? '<span class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5">Still to pick</span>' : ''}
          </div>
          <p class="text-[11px] text-audit-muted mt-1 ml-7">${sub}</p>
        </div>`;
      const alongSel = CROSSING_ALONG_OPTIONS.find(o => o.id === crossingDetail.along);
      const acrossSel = levels.find(l => l.score === crossingDetail.across);
      optionsHtml = `
        ${pedestrianStreet ? '' : crossingWhereHtml()}
        <div class="rounded-xl border ${needAcross ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3 mb-3">
          ${subHead('1', 'Across the road', NARROW_ROAD_SIZES.includes(currentSession.roadSize) ? 'Getting from one side of this road to the other. On a road this narrow, no refuge island is needed.' : 'Getting from one side of this road to the other.', crossingDetail.across !== null, needAcross)}
          ${crossingExplainerHtml('across')}
          <div role="radiogroup" aria-label="Across the road" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${levels.map(l => paramOptionButton({
            on: crossingDetail.across === l.score, disabled: false, onclick: `pickParamLevel('intersection', '${l.score}')`, score: l.score, title: stripLevelNumber(l.title), hint: l.criteria
          })).join('')}</div>
          ${acrossSel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(acrossSel.criteria)}</p>` : ''}
        </div>
        <div class="rounded-xl border ${needAlong ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3">
          ${subHead('2', 'Along the way', 'Side streets, lanes and building entrances you cross while walking along this road. Kerb ramps are rated under Level & Step-free.', !!crossingDetail.along, needAlong)}
          ${crossingExplainerHtml('along')}
          <div role="radiogroup" aria-label="Along the way" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${CROSSING_ALONG_OPTIONS.map(o => paramOptionButton({
            on: crossingDetail.along === o.id, disabled: false, onclick: `pickCrossingAlong('${o.id}')`, score: o.score, title: o.label, hint: o.criteria
          })).join('')}</div>
          ${alongSel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(alongSel.criteria)}</p>` : ''}
        </div>`;
      if (crossingDetail.across === null && !crossingDetail.along) explain = 'Pick both. The score is the average of the two.';
      else if (crossingDetail.across === null) explain = 'Now pick across the road, at the top of this card.';
      else if (!crossingDetail.along) explain = 'Now pick along the way.';
      else explain = '';
    } else if (isWidthParam) {
      if (!hasDensityChoice) {
        optionsHtml = `<p class="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Choose the density in step 2 first: footpath width is scored against how busy the street is. <button type="button" onclick="wizardGoTo(2)" class="underline font-bold">Go to step 2</button></p>`;
      } else {
        optionsHtml = `<div role="radiogroup" aria-label="Footpath width" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${WIDTH_DENSITY_MATRIX.filter(b => b.code !== 'pedestrian').map(b => paramOptionButton({
          on: activeBandCode === b.code, disabled: false, onclick: `pickParamLevel('footpath', '${escapeAttr(b.code)}')`,
          score: computeMatrixWidthScore(b.code, activeDensity), title: b.fullLabel, hint: `Clear walking width: ${b.fullLabel}. Score for ${activeDensity || 'this density'}: ${computeMatrixWidthScore(b.code, activeDensity)}.`
        })).join('')}</div>`;
        if (activeBandCode) explain = describeMatrixWidthScore(activeBandCode, activeDensity);
      }
    } else if (isSafetyParam) {
      const needLight = safetyDetail.eyes !== null && !safetyDetail.lighting;
      const needEyes = !!safetyDetail.lighting && safetyDetail.eyes === null;
      const subHead = (num, label, done, needed) => `<div class="flex items-center gap-2 mb-2">
          <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${done ? 'bg-emerald-600 text-white' : 'bg-audit-ink text-audit-accent'}">${done ? '✓' : num}</span>
          <span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${label}</span>
          ${needed ? '<span class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5">Still to pick</span>' : ''}
        </div>`;
      optionsHtml = `
        <div class="rounded-xl border ${needLight ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3 mb-3">
          ${subHead('1', 'Lighting', !!safetyDetail.lighting, needLight)}
          <div role="radiogroup" aria-label="Lighting" id="safety-lighting-group" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${SAFETY_LIGHTING_OPTIONS.map(o => paramOptionButton({
            on: safetyDetail.lighting === o.id, disabled: false, onclick: `pickSafetyLighting('${o.id}')`, score: o.score, title: o.label, hint: SAFETY_LIGHTING_HINTS[o.id]
          })).join('')}</div>
        </div>
        <div class="rounded-xl border ${needEyes ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3">
          ${subHead('2', 'Eyes on street', safetyDetail.eyes !== null, needEyes)}
          <div role="radiogroup" aria-label="Eyes on street" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${levels.map(l => paramOptionButton({
            on: safetyDetail.eyes === l.score, disabled: false, onclick: `pickParamLevel('personal_safety', '${l.score}')`, score: l.score, title: stripLevelNumber(l.title), hint: l.criteria
          })).join('')}</div>
        </div>`;
      const eyes = levels.find(l => l.score === safetyDetail.eyes);
      if (safetyDetail.eyes === null && !safetyDetail.lighting) explain = 'Pick lighting and eyes on street. The score is the average of the two.';
      else if (safetyDetail.eyes === null) explain = 'Now pick eyes on street.';
      else if (!safetyDetail.lighting) explain = 'Now pick lighting, at the top of this card.';
      else explain = eyes ? eyes.criteria : '';
    } else {
      const unpavedOn = id === 'surface' && noFootpath && currentSession.surfaceUnpaved;
      optionsHtml = `<div role="radiogroup" aria-label="${escapeAttr(paramDef.name)}" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${levels.map(l => paramOptionButton({
        on: hasScore && !unpavedOn && Number(rawScore) === l.score, disabled: false, onclick: `pickParamLevel('${id}', '${l.score}')`, score: l.score, title: stripLevelNumber(l.title), hint: l.criteria
      })).join('')}${id === 'surface' && noFootpath ? paramOptionButton({ on: unpavedOn, disabled: false, onclick: 'pickSurfaceUnpaved()', score: UNPAVED_EDGE.score, title: UNPAVED_EDGE.title, hint: UNPAVED_EDGE.criteria }) : ''}</div>`;
      const sel = unpavedOn ? UNPAVED_EDGE : (hasScore ? levels.find(l => l.score === Number(rawScore)) : null);
      if (sel) explain = sel.criteria;
    }

    return `
      <article id="param-card-${id}" data-done="${done ? '1' : '0'}" class="bg-white rounded-2xl border ${done ? 'border-audit-line' : 'border-audit-ink/20'} shadow-xs p-4 sm:p-5">
        <div class="flex items-start gap-3 mb-3">
          <span class="w-7 h-7 rounded-full bg-audit-accent text-audit-ink text-xs font-extrabold flex items-center justify-center shrink-0 tabular-nums">${idx + 1}</span>
          <div class="flex-1 min-w-0">
            <h3 class="text-base font-bold text-audit-ink leading-tight">${escapeHtml(paramDef.name)} <span title="Weight in the overall score" class="ml-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-audit-ink text-audit-accent tabular-nums align-middle">${paramDef.weight}%</span></h3>
            ${paramDef.hint && !isSafetyParam ? `<p class="text-xs text-audit-muted mt-1">${escapeHtml(paramDef.hint)}</p>` : (isSafetyParam ? `<p class="text-xs text-audit-muted mt-1">${escapeHtml(paramDef.hint || '')}</p>` : '')}
          </div>
          <span id="param-active-score-${id}" class="text-base font-extrabold tabular-nums shrink-0" style="color:${col}">${hasScore ? Number(rawScore) : ''}</span>
        </div>
        ${contextNote}
        ${crossingPrefix}
        ${optionsHtml}
        ${explain ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2.5">${escapeHtml(explain)}</p>` : ''}
        ${noteBlock}
      </article>`;
  }).join('');
  renderWizardStepper();
  renderMonsoonCard('street');
}

function getMissingParameters() {
  return PARAMETERS.filter(param => {
    // Level & Step-free: not asked without a footpath, and ratings saved before it existed can be edited without it
    if (param.id === 'level') {
      if (currentSession?.noFootpath) return false;
      if (currentSession?.isEditingSavedEntry && !currentSession?.levelDetail?.ramps && !currentSession?.levelDetail?.path) return false;
      return !isParamDone('level');
    }
    if (!hasRecordedScore(currentSession?.scores?.[param.id])) return true;
    // Personal safety needs both halves: eyes on street and lighting
    if (param.id === 'personal_safety') { const d = currentSession?.safetyDetail; return !!d && (d.lighting === null || d.lighting === undefined); }
    if (param.id === 'intersection') { const d = currentSession?.crossingDetail; return !!d && (d.along === null || d.along === undefined); }
    if (param.id === 'shade') return !isParamDone('shade');
    if (param.id === 'accessibility') return !isParamDone('accessibility');
    return false;
  });
}

function validateParametersComplete(showErrorBanner = true) {
  const missing = getMissingParameters();
  if (missing.length === 0) return true;
  wizardGoTo(3, { scroll: false });
  renderParameterCards();
  if (showErrorBanner) {
    showBanner(`Please select a score level for all ${PARAMETERS.length} parameters before continuing.`, 'warn');
    showSubmitFeedbackCard(`Please select a score level for all ${PARAMETERS.length} parameters before submitting.`, 'warn');
  }
  switchView('audit');
  const firstMissing = missing[0];
  setTimeout(() => {
    const targetEl = byId(`param-card-${firstMissing.id}`)?.querySelector('button') || byId(`rubric-select-${firstMissing.id}`);
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (typeof targetEl.focus === 'function') targetEl.focus();
    }
  }, 60);
  return false;
}

function switchView(viewName) {
  try {
    const validViews = ['audit', 'analytics', 'saved', 'account', 'about', 'privacy', 'terms', 'leaderboard', 'admin'];
    const nextView = validViews.includes(viewName) ? viewName : 'audit';
    appMode = 'audit';
    currentView = nextView;

    syncModeAndViewVisibility();

    if (currentView === 'audit') renderFieldAuditView();
    else if (currentView === 'analytics') renderAnalyticsView();
    else if (currentView === 'leaderboard') renderLeaderboardView();
    else if (currentView === 'admin') renderAdminView();
    else if (currentView === 'account') renderAccountView();
    else if (currentView === 'saved') {
      syncExportDataPanelState();
      renderSavedRoadsView();
      renderAuthUiState();
    }
    try { window.scrollTo(0, 0); } catch (_) {}
  } catch (err) {
    surfaceRuntimeError('Switch Sub-View', err);
  }
}

// =======================================================================
// 11A. ANALYSIS VIEW ACROSS SUBMITTED ROADS & SUBMISSIONS
// =======================================================================

let analysisSortKey = 'score-desc';
let analysisTierFilter = 'all';

function setAnalysisSort(key) {
  analysisSortKey = key || 'score-desc';
  renderAnalyticsView();
}

function setAnalysisTierFilter(tier) {
  analysisTierFilter = tier || 'all';
  renderAnalyticsView();
}

function renderAnalyticsView() {
  const container = byId('analytics-container');
  if (!container) return;
  if (isInitialDataLoading) {
    container.innerHTML = loadingBlockHtml('Loading analysis…');
    return;
  }

  try {
    const savedEntries = loadSavedSubmissions();
    const safeSegments = Array.isArray(allSegments) ? allSegments : [];
    const allScores = savedEntries
      .map(item => computeSubmissionWeightedScore(item.submission))
      .filter(v => hasRecordedScore(v))
      .map(Number);

    const overallMedian = computeMedian(allScores);
    const totalSubmissions = savedEntries.length;
    const auditedRoadsCount = safeSegments.length;

    const roadMedians = safeSegments
      .map(seg => seg?.overallMedian)
      .filter(v => hasRecordedScore(v))
      .map(Number);

    const goodRoadsCount = roadMedians.filter(s => s >= 70).length;
    const moderateRoadsCount = roadMedians.filter(s => s >= 40 && s < 70).length;
    const poorRoadsCount = roadMedians.filter(s => s < 40).length;

    const totalMeters = safeSegments.reduce((acc, s) => acc + (Number.isFinite(Number(s?.lengthMeters)) ? Number(s.lengthMeters) : 0), 0);
    const lengthDisplay = totalMeters >= 1000
      ? `${(totalMeters / 1000).toFixed(2)} km`
      : `${totalMeters} m`;

    const paramStats = PARAMETERS.map(p => {
      const vals = savedEntries
        .map(item => item.submission?.scores?.[p.id])
        .filter(v => hasRecordedScore(v))
        .map(Number);
      const med = computeMedian(vals);
      const avg = vals.length > 0
        ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10
        : null;
      return {
        ...p,
        median: med,
        mean: avg,
        count: vals.length
      };
    });

    const slotStats = TIMING_SLOTS.map(slot => {
      const vals = savedEntries
        .filter(item => item.submission?.timingSlot === slot.id)
        .map(item => computeSubmissionWeightedScore(item.submission))
        .filter(v => hasRecordedScore(v))
        .map(Number);
      return {
        ...slot,
        median: computeMedian(vals),
        count: vals.length
      };
    });

    const zoningMap = new Map();
    ZONING_OPTIONS.forEach(z => zoningMap.set(z, []));
    safeSegments.forEach(seg => {
      if (!seg || !hasRecordedScore(seg.overallMedian)) return;
      const z = normalizeZoningValue(seg.zoning);
      if (!zoningMap.has(z)) zoningMap.set(z, []);
      zoningMap.get(z).push(Number(seg.overallMedian));
    });
    const zoningStats = Array.from(zoningMap.entries()).map(([zoning, vals]) => ({
      zoning,
      median: computeMedian(vals),
      count: vals.length
    }));

    const densityStats = DENSITY_OPTIONS.map(d => {
      const vals = safeSegments
        .filter(seg => normalizeDensityValue(seg?.density) === d && hasRecordedScore(seg?.overallMedian))
        .map(seg => Number(seg.overallMedian));
      return {
        density: d,
        median: computeMedian(vals),
        count: vals.length
      };
    });


    const MIN_TILE_SAMPLE = 3;
    const fmt1 = v => Number(v).toFixed(1);
    const roadGroups = new Map();
    savedEntries.forEach(item => {
      const sub = item.submission;
      if (!sub || sub.roadId === null || sub.roadId === undefined) return;
      const k = String(sub.roadId);
      if (!roadGroups.has(k)) roadGroups.set(k, []);
      roadGroups.get(k).push(sub);
    });

    // Strongest / weakest parameter
    const ratedParams = paramStats.filter(p => p.count >= MIN_TILE_SAMPLE && hasRecordedScore(p.median))
      .slice().sort((a, b) => Number(b.median) - Number(a.median));
    const strongestParam = ratedParams.length >= 2 ? ratedParams[0] : null;
    const weakestParam = ratedParams.length >= 2 ? ratedParams[ratedParams.length - 1] : null;

    // Neighbourhoods
    const nbMap = new Map();
    let noNeighbourhoodRoads = 0;
    safeSegments.forEach(seg => {
      if (!seg || !hasRecordedScore(seg.overallMedian)) return;
      const name = canonicalNeighbourhood(seg.locality);
      if (!name) { noNeighbourhoodRoads += 1; return; }
      if (!nbMap.has(name)) nbMap.set(name, []);
      nbMap.get(name).push(Number(seg.overallMedian));
    });
    const nbStats = Array.from(nbMap.entries())
      .map(([name, vals]) => ({ name, median: computeMedian(vals), count: vals.length }))
      .sort((a, b) => Number(b.median) - Number(a.median) || a.name.localeCompare(b.name));

    // Accessibility and lighting, per road
    const roadMedianOf = (subs, getter) => {
      const vals = subs.map(getter).filter(v => hasRecordedScore(v)).map(Number);
      return vals.length ? computeMedian(vals) : null;
    };
    const accRoads = [], litRoads = [];
    roadGroups.forEach(subs => {
      const a = roadMedianOf(subs, x => x.scores?.accessibility);
      if (a !== null) accRoads.push(a);
      const l = roadMedianOf(subs, x => {
        const o = SAFETY_LIGHTING_OPTIONS.find(op => op.id === x.safetyDetail?.lighting);
        return o ? o.score : null;
      });
      if (l !== null) litRoads.push(l);
    });
    const accGood = accRoads.filter(v => v >= 80).length;
    const litGood = litRoads.filter(v => v >= 75).length;

    // Change over time. Only ratings of the SAME stretch (routes overlapping by half or more) and the
    // same side of the road are compared, so a rating of a different part of the road isn't
    // mistaken for the road getting better or worse.
    const trendRows = [];
    roadGroups.forEach(subs => {
      const scored = subs
        .map(x => ({ sub: x, score: computeSubmissionWeightedScore(x), pts: Array.isArray(x.pathCoords) ? x.pathCoords : [] }))
        .filter(x => hasRecordedScore(x.score) && x.pts.length >= 2)
        .sort((a, b) => String(a.sub.auditDate || '').localeCompare(String(b.sub.auditDate || '')) ||
                        String(a.sub.createdAt || '').localeCompare(String(b.sub.createdAt || '')));
      if (scored.length < 2) return;
      const sideKey = x => (x.sub.sideMode === 'one' && x.sub.side) ? x.sub.side : 'both';
      const sameStretch = (a, b) => sideKey(a) === sideKey(b)
        && Math.max(overlapShare(a.pts, [b.pts]), overlapShare(b.pts, [a.pts])) >= 0.5;
      // Group ratings into stretches: each rating joins the first group it overlaps
      const groups = [];
      scored.forEach(x => {
        const g = groups.find(grp => grp.some(y => sameStretch(x, y)));
        if (g) g.push(x); else groups.push([x]);
      });
      const withChange = groups.filter(g => g.length >= 2 && String(g[0].sub.auditDate) !== String(g[g.length - 1].sub.auditDate));
      withChange.forEach((g, gi) => {
        const first = Number(g[0].score), last = Number(g[g.length - 1].score);
        const name = (g[g.length - 1].sub.roadName || 'Road') + (withChange.length > 1 ? ` (stretch ${gi + 1})` : '')
          + (sideKey(g[0]) !== 'both' ? ` · ${sideDescription(g[0].sub)}` : '');
        trendRows.push({ name, first, last, delta: last - first });
      });
    });
    const improvedRows = trendRows.filter(r => r.delta >= 5).sort((a, b) => b.delta - a.delta).slice(0, 3);
    const declinedRows = trendRows.filter(r => r.delta <= -5).sort((a, b) => a.delta - b.delta).slice(0, 3);

    const waitingMsg = text => `<div class="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-4 text-center text-xs text-audit-muted">${text}</div>`;
    const CARD_HINTS = {
      'Score spread': 'Good is 70 or more, Moderate 40 to 69.9, Poor below 40, using each road\'s median score.',
      'Strengths and gaps': 'The parameters with the highest and lowest median ratings across all rated roads.',
      'Access and lighting': 'Accessibility is how easy the road is for wheelchairs, prams and older people. Lighting comes from the personal safety rating.',
      'Change over time': 'Compares earlier and newer ratings of the same stretch and side of a road, walked on different dates. Ratings of different parts of a road are not compared.',
      'Temporal Personal Safety Analysis': 'Personal safety combines eyes on the street (people, shops and activity around you) and lighting, split by the time of day the rating was made.'
    };
    const cardShell = (eyebrow, title, body, hint = CARD_HINTS[eyebrow] || '') => `
      <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-3">
        <div>
          <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted inline-flex items-center">${eyebrow}${hint ? hintIcon(hint) : ''}</span>
          <h3 class="text-sm sm:text-base font-bold text-audit-ink">${title}</h3>
        </div>
        ${body}
      </div>`;

    const spreadTotal = goodRoadsCount + moderateRoadsCount + poorRoadsCount;
    const spreadSeg = (n, color, label) => n > 0
      ? `<div title="${label}: ${n}" style="width:${(n / spreadTotal) * 100}%; background-color:${color}" class="h-full"></div>` : '';
    const spreadLegend = (n, color, label) => `
      <div class="flex items-center justify-between text-xs">
        <span class="flex items-center gap-2 font-bold text-audit-ink"><span class="inline-block w-2.5 h-2.5 rounded-full" style="background-color:${color}"></span>${label}</span>
        <span class="font-extrabold tabular-nums">${n} road${n === 1 ? '' : 's'}</span>
      </div>`;
    const spreadHtml = cardShell('Score spread', 'How many roads are good, moderate or poor',
      spreadTotal === 0
        ? waitingMsg('Shows once roads have been rated.')
        : `<div class="w-full h-4 rounded-full bg-gray-100 overflow-hidden flex">
             ${spreadSeg(goodRoadsCount, '#15803D', 'Good')}${spreadSeg(moderateRoadsCount, '#F59E0B', 'Moderate')}${spreadSeg(poorRoadsCount, '#DC2626', 'Poor')}
           </div>
           <div class="space-y-1.5">
             ${spreadLegend(goodRoadsCount, '#15803D', 'Good (70+)')}
             ${spreadLegend(moderateRoadsCount, '#F59E0B', 'Moderate (40–69.9)')}
             ${spreadLegend(poorRoadsCount, '#DC2626', 'Poor (below 40)')}
           </div>`);

    const paramTile = (label, p, tone) => `
      <div class="rounded-xl border border-audit-line bg-gray-50/70 p-3 space-y-1">
        <div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">${label}</div>
        <div class="text-sm font-bold text-audit-ink">${escapeHtml(p.name)}</div>
        <div class="text-xl font-extrabold tabular-nums" style="color:${scoreToColorHex(p.median)}">${fmt1(p.median)} / 100</div>
        <div class="text-[11px] text-audit-muted tabular-nums">${p.count} rating(s)</div>
      </div>`;
    const extremesHtml = cardShell('Strengths and gaps', 'Which parameter scores highest and lowest',
      strongestParam
        ? `<div class="grid grid-cols-2 gap-2.5">${paramTile('Highest', strongestParam)}${paramTile('Lowest', weakestParam)}</div>`
        : waitingMsg(`Shows once at least two parameters have ${MIN_TILE_SAMPLE} or more ratings.`));

    const nbRow = n => {
      const early = n.count < MIN_TILE_SAMPLE;
      const color = early ? '#94A3B8' : scoreToColorHex(n.median);
      return `
        <div class="space-y-1">
          <div class="flex items-center justify-between gap-2 text-xs">
            <div class="min-w-0 truncate">
              <span class="font-bold text-audit-ink">${escapeHtml(n.name)}</span>
              <span class="text-[11px] text-audit-muted ml-1.5 tabular-nums">${n.count} road${n.count === 1 ? '' : 's'}${early ? ' · early data' : ''}</span>
            </div>
            <span class="font-extrabold tabular-nums shrink-0" style="color:${color}">${fmt1(n.median)} / 100</span>
          </div>
          <div class="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full" style="width:${Math.max(0, Math.min(100, Number(n.median)))}%; background-color:${color}"></div></div>
        </div>`;
    };
    const nbShown = nbStats.slice(0, 8), nbRest = nbStats.slice(8);
    const neighbourhoodHtml = cardShell('Neighbourhoods', 'How neighbourhoods compare',
      nbStats.length === 0
        ? waitingMsg('Shows once roads are rated with a neighbourhood.')
        : `<div class="space-y-3">${nbShown.map(nbRow).join('')}</div>
           ${nbRest.length ? `<details class="text-xs"><summary class="cursor-pointer font-bold text-audit-slate underline">Show ${nbRest.length} more</summary><div class="space-y-3 mt-3">${nbRest.map(nbRow).join('')}</div></details>` : ''}
           <p class="text-[11px] text-audit-muted">Median of road scores. Neighbourhoods with fewer than ${MIN_TILE_SAMPLE} roads are marked early data.${noNeighbourhoodRoads ? ` ${noNeighbourhoodRoads} rated road(s) have no neighbourhood.` : ''}</p>`);

    const shareRow = (label, good, total, goodText) => total >= MIN_TILE_SAMPLE
      ? `<div class="space-y-1">
           <div class="flex items-center justify-between text-xs"><span class="font-bold text-audit-ink">${label}</span><span class="font-extrabold tabular-nums">${good} of ${total} roads</span></div>
           <div class="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full bg-emerald-600" style="width:${(good / total) * 100}%"></div></div>
           <div class="text-[11px] text-audit-muted">${goodText}</div>
         </div>`
      : `<div class="text-xs"><span class="font-bold text-audit-ink">${label}</span>
           <div class="text-[11px] text-audit-muted">Needs ratings on ${MIN_TILE_SAMPLE} roads (now ${total}).</div></div>`;
    const accLitHtml = cardShell('Access and lighting', 'How many roads are easy to use and well lit',
      `<div class="space-y-3.5">
         ${shareRow('Easy to use for everyone', accGood, accRoads.length, 'Accessibility score 80 or more (step-free, tactile paving, signals, signs).')}
         ${shareRow('Well lit', litGood, litRoads.length, 'Lighting rated "Well lit" or "Mostly lit".')}
       </div>`);

    const trendRow = (r, up) => `
      <div class="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-gray-100 last:border-b-0">
        <div class="min-w-0 truncate"><span class="font-bold text-audit-ink">${escapeHtml(r.name)}</span>
          <span class="text-[11px] text-audit-muted ml-1.5 tabular-nums">${fmt1(r.first)} → ${fmt1(r.last)}</span></div>
        <span class="font-extrabold tabular-nums shrink-0 ${up ? 'text-emerald-700' : 'text-red-600'}">${up ? '▲ +' : '▼ '}${fmt1(r.delta)}</span>
      </div>`;
    const trendHtml = cardShell('Change over time', 'Which roads are getting better or worse',
      trendRows.length === 0
        ? waitingMsg('Shows once a road has been rated more than once.')
        : (improvedRows.length || declinedRows.length)
          ? `<div>${improvedRows.map(r => trendRow(r, true)).join('')}${declinedRows.map(r => trendRow(r, false)).join('')}</div>
             <p class="text-[11px] text-audit-muted">The first rating of a stretch compared with its latest, on the same stretch and side of the road. Only changes of 5 points or more are shown.</p>`
          : waitingMsg('No road has changed by 5 points or more yet.'));

    // ---- Temporal Personal Safety: how safety, eyes on street and lighting change through the day ----
    const LIGHT_KEYS = ['well', 'mostly', 'patchy', 'unlit', 'na'];
    const safetySlotStats = TIMING_SLOTS.map(slot => {
      const subs = savedEntries.map(item => item.submission).filter(sub => sub && sub.timingSlot === slot.id);
      const safetyVals = subs.map(sub => sub.scores?.personal_safety).filter(v => hasRecordedScore(v)).map(Number);
      const eyesVals = subs.map(sub => sub.safetyDetail?.eyes).filter(v => hasRecordedScore(v)).map(Number);
      const lightCounts = { well: 0, mostly: 0, patchy: 0, unlit: 0, na: 0 };
      subs.forEach(sub => {
        const l = sub.safetyDetail?.lighting;
        if (l && Object.prototype.hasOwnProperty.call(lightCounts, l)) lightCounts[l] += 1;
      });
      const lightTotal = LIGHT_KEYS.reduce((a, k) => a + lightCounts[k], 0);
      const lightAssessed = lightTotal - lightCounts.na;
      const lightingVals = subs
        .map(sub => SAFETY_LIGHTING_OPTIONS.find(o => o.id === sub.safetyDetail?.lighting))
        .filter(o => o && o.score !== null)
        .map(o => o.score);
      return {
        ...slot,
        count: safetyVals.length,
        safetyMedian: computeMedian(safetyVals),
        eyesMedian: computeMedian(eyesVals),
        lightingMedian: computeMedian(lightingVals),
        lightCounts,
        lightTotal,
        lightAssessed,
        wellLitShare: lightAssessed > 0 ? (lightCounts.well + lightCounts.mostly) / lightAssessed : null
      };
    });

    // Same road rated in daylight (morning/afternoon) and after dark (evening/night)
    const dayNightRows = [];
    roadGroups.forEach(subs => {
      const day = subs.filter(x => x.timingSlot === 'morning' || x.timingSlot === 'afternoon').map(x => x.scores?.personal_safety).filter(v => hasRecordedScore(v)).map(Number);
      const dark = subs.filter(x => x.timingSlot === 'evening' || x.timingSlot === 'night').map(x => x.scores?.personal_safety).filter(v => hasRecordedScore(v)).map(Number);
      if (!day.length || !dark.length) return;
      const dayMed = computeMedian(day), darkMed = computeMedian(dark);
      dayNightRows.push({ name: subs[0]?.roadName || 'Road', dayMed, darkMed, delta: darkMed - dayMed });
    });
    const dayNightMedianDelta = computeMedian(dayNightRows.map(r => r.delta));
    const lessSafeAfterDark = dayNightRows.filter(r => r.delta <= -5).length;
    const worstDayNight = dayNightRows.slice().sort((a, b) => a.delta - b.delta).slice(0, 3).filter(r => r.delta < 0);

    const lightColor = { well: scoreToColorHex(100), mostly: scoreToColorHex(75), patchy: scoreToColorHex(50), unlit: scoreToColorHex(0), na: '#CBD5E1' };
    const lightLabel = { well: 'Well lit', mostly: 'Mostly lit', patchy: 'Patchy', unlit: 'Unlit/broken', na: "Can't tell" };
    const safetySlotRow = s => {
      const has = hasRecordedScore(s.safetyMedian);
      const color = has ? scoreToColorHex(s.safetyMedian) : '#94A3B8';
      const lightBar = s.lightTotal > 0
        ? LIGHT_KEYS.map(k => s.lightCounts[k] > 0
          ? `<div title="${escapeAttr(lightLabel[k])}: ${s.lightCounts[k]}" style="width:${(s.lightCounts[k] / s.lightTotal) * 100}%; background-color:${lightColor[k]}" class="h-full"></div>`
          : '').join('')
        : '';
      return `
        <div class="rounded-xl border border-audit-line bg-gray-50/70 p-3 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-xs font-extrabold text-audit-ink">${escapeHtml(s.label)}</div>
              <div class="text-[11px] text-audit-muted tabular-nums">${s.count} rating${s.count === 1 ? '' : 's'}${s.count > 0 && s.count < MIN_TILE_SAMPLE ? ' · early data' : ''}</div>
            </div>
            <div class="text-right shrink-0">
              <div class="text-lg font-extrabold tabular-nums" style="color:${color}">${has ? `${fmt1(s.safetyMedian)}<span class="text-[11px] font-semibold text-audit-muted"> / 100</span>` : '—'}</div>
              <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">Personal safety</div>
            </div>
          </div>
          <div class="w-full h-2.5 rounded-full bg-gray-200 overflow-hidden"><div class="h-full rounded-full" style="width:${has ? Math.max(0, Math.min(100, Number(s.safetyMedian))) : 0}%; background-color:${color}"></div></div>
          <div class="space-y-0.5 text-[11px] tabular-nums">
            <div class="flex items-center justify-between gap-2"><span class="text-audit-muted">Eyes on street</span> <strong class="text-audit-ink whitespace-nowrap">${hasRecordedScore(s.eyesMedian) ? `${fmt1(s.eyesMedian)} / 100` : '—'}</strong></div>
            <div class="flex items-center justify-between gap-2"><span class="text-audit-muted">Lighting</span> <strong class="text-audit-ink whitespace-nowrap">${hasRecordedScore(s.lightingMedian) ? `${fmt1(s.lightingMedian)} / 100` : '—'}</strong></div>
          </div>
          <div>
            <div class="w-full h-2 rounded-full bg-gray-200 overflow-hidden flex">${lightBar}</div>
            <div class="text-[10px] text-audit-muted mt-1 tabular-nums">${s.lightAssessed > 0 ? `${Math.round(s.wellLitShare * 100)}% well or mostly lit (of ${s.lightAssessed} assessed)` : 'No lighting assessed yet'}</div>
          </div>
        </div>`;
    };
    const lightLegendHtml = LIGHT_KEYS.map(k => `<span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full" style="background-color:${lightColor[k]}"></span>${escapeHtml(lightLabel[k])}</span>`).join('');
    const anySafetyData = safetySlotStats.some(s => s.count > 0);
    const dayNightHtml = dayNightRows.length === 0
      ? `<div class="text-[11px] text-audit-muted">Day vs after-dark comparison appears once the same road is rated both in daylight (morning/afternoon) and after dark (evening/night).</div>`
      : `
        <div class="rounded-xl border border-audit-line bg-white p-3 space-y-2">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <div class="text-xs font-extrabold text-audit-ink">Same road, daylight vs after dark</div>
            <div class="text-[11px] text-audit-muted tabular-nums">${dayNightRows.length} road${dayNightRows.length === 1 ? '' : 's'} rated in both</div>
          </div>
          <div class="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <div class="text-sm tabular-nums"><span class="text-audit-muted text-[11px]">Median change after dark</span>
              <strong class="${dayNightMedianDelta < 0 ? 'text-red-600' : 'text-emerald-700'}">${dayNightMedianDelta > 0 ? '+' : ''}${fmt1(dayNightMedianDelta)} pts</strong></div>
            <div class="text-sm tabular-nums"><span class="text-audit-muted text-[11px]">Feel less safe after dark (−5 pts or more)</span>
              <strong class="text-audit-ink">${lessSafeAfterDark} of ${dayNightRows.length}</strong></div>
          </div>
          ${worstDayNight.length ? `<div class="pt-1 border-t border-gray-100">${worstDayNight.map(r => `
            <div class="flex items-center justify-between gap-2 text-xs py-1">
              <span class="min-w-0 truncate font-bold text-audit-ink">${escapeHtml(r.name)}</span>
              <span class="shrink-0 tabular-nums text-[11px] text-audit-muted">${fmt1(r.dayMed)} → ${fmt1(r.darkMed)} <strong class="text-red-600">▼ ${fmt1(r.delta)}</strong></span>
            </div>`).join('')}</div>` : ''}
        </div>`;
    // ---- Seasons: how walkability changes through the year ----
    const seasonSubs = savedEntries.map(item => item.submission).filter(sub => sub && isRatingCurrent(sub));
    const seasonStats = SEASONS.map(se => {
      const subs = seasonSubs.filter(sub => seasonOf(sub.auditDate) === se.id);
      const overall = subs.map(sub => computeSubmissionWeightedScore(sub)).filter(v => hasRecordedScore(v)).map(Number);
      const byParam = {};
      PARAMETERS.forEach(p => {
        const vals = subs.map(sub => sub.scores?.[p.id]).filter(v => hasRecordedScore(v)).map(Number);
        byParam[p.id] = vals.length ? computeMedian(vals) : null;
      });
      return { ...se, count: overall.length, median: overall.length ? computeMedian(overall) : null, byParam };
    });
    const seasonTile = st => `
      <div class="rounded-xl border border-audit-line bg-gray-50/70 p-3 space-y-1.5">
        <div class="flex items-baseline justify-between gap-2"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${st.label}</span><span class="text-[10px] text-audit-muted">${st.range}</span></div>
        <div class="text-xl font-extrabold tabular-nums" style="color:${st.median !== null ? scoreToColorHex(st.median) : '#94A3B8'}">${st.median !== null ? `${fmt1(st.median)} <span class="text-xs font-semibold text-audit-muted">/ 100</span>` : '—'}</div>
        <div class="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full" style="width:${st.median !== null ? Math.max(2, st.median) : 0}%;background:${st.median !== null ? scoreToColorHex(st.median) : '#CBD5E1'}"></div></div>
        <div class="text-[11px] text-audit-muted tabular-nums">${st.count} rating${st.count === 1 ? '' : 's'}${st.count > 0 && st.count < MIN_TILE_SAMPLE ? ' · early data' : ''}</div>
      </div>`;
    const seasonParamTable = `
      <details class="text-xs">
        <summary class="cursor-pointer font-bold text-audit-slate underline">By parameter</summary>
        <div class="overflow-x-auto mt-2">
          <table class="w-full text-left tabular-nums">
            <thead><tr class="text-[10px] uppercase tracking-wider text-audit-muted"><th class="py-1 pr-2 font-bold">Parameter</th>${SEASONS.map(se => `<th class="py-1 px-2 font-bold text-right">${se.label}</th>`).join('')}</tr></thead>
            <tbody>${PARAMETERS.map(p => `<tr class="border-t border-gray-100"><td class="py-1.5 pr-2 font-semibold text-audit-ink">${escapeHtml(p.name)}</td>${seasonStats.map(st => {
              const v = st.byParam[p.id];
              return `<td class="py-1.5 px-2 text-right font-extrabold" style="color:${v !== null ? scoreToColorHex(v) : '#94A3B8'}">${v !== null ? fmt1(v) : '—'}</td>`;
            }).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>
      </details>`;
    const seasonHtml = cardShell('Seasons', 'How walkability changes through the year',
      seasonStats.every(st => st.count === 0)
        ? waitingMsg('Shows once roads have been rated.')
        : `<div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">${seasonStats.map(seasonTile).join('')}</div>
           ${(() => {
             const ms = summarizeMonsoon(seasonSubs.filter(sub => monsoonApplies(sub.auditDate) && sub.monsoon && sub.monsoon.water).map(sub => sub.monsoon)
               .concat((typeof junctionRatings !== 'undefined' ? junctionRatings : []).filter(r => r.monsoon && ratingAgeDays(r) <= RATING_MAX_AGE_DAYS).map(r => r.monsoon)));
             if (!ms) return `<div class="monsoon-card rounded-xl px-3.5 py-3 text-xs text-sky-950"><div class="monsoon-rain" aria-hidden="true"></div><span class="relative">Monsoon conditions (waterlogging, slippery surfaces, hazards) show here once roads are rated in the monsoon.</span></div>`;
             const pct = v => `${Math.round(v * 100)}%`;
             return `<div class="monsoon-card rounded-xl px-3.5 py-3 space-y-2">
               <div class="monsoon-rain" aria-hidden="true"></div>
               <div class="relative flex items-center justify-between gap-2"><span class="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-sky-950">${RAIN_ICON.replace('w-5 h-5', 'w-4 h-4')}Monsoon conditions</span>
                 <span class="text-lg font-extrabold tabular-nums text-sky-950">${ms.median !== null ? ms.median.toFixed(0) : '—'}<span class="text-xs font-semibold"> / 100</span></span></div>
               <div class="relative grid grid-cols-2 sm:grid-cols-4 gap-2 text-sky-950">
                 <div><div class="text-xl font-extrabold tabular-nums">${pct(ms.waterlogShare)}</div><div class="text-[11px]">waterlog ankle-deep or more</div></div>
                 <div><div class="text-xl font-extrabold tabular-nums">${pct(ms.slipperyShare)}</div><div class="text-[11px]">slippery along much of it</div></div>
                 <div><div class="text-xl font-extrabold tabular-nums">${pct(ms.rowFloodShare)}</div><div class="text-[11px]">whole road floods, edge to edge</div></div>
                 <div><div class="text-xl font-extrabold tabular-nums">${ms.noShelterShare !== null ? pct(ms.noShelterShare) : '—'}</div><div class="text-[11px]">little or no shelter from rain</div></div>
                 <div class="col-span-2 sm:col-span-4"><div class="text-[11px] font-bold">Most reported hazards</div><div class="text-xs">${ms.topHazards.length ? escapeHtml(ms.topHazards.join(' · ')) : 'None reported'}</div></div>
               </div>
               <p class="relative text-[11px] text-sky-900/80">From ${ms.count} monsoon rating${ms.count === 1 ? '' : 's'} of roads and junctions. A separate monsoon score: it doesn't change walkability scores.</p>
             </div>`;
           })()}
           ${seasonParamTable}
           <p class="text-[11px] text-audit-muted">Medians of individual ratings, grouped by the date the road was walked. Ratings older than two years are not counted.</p>`,
      'Groups ratings by the season the road was walked in: monsoon 1 June to 15 October, winter 16 October to 15 March, summer 16 March to 31 May.');

    const temporalSafetyHtml = cardShell('Temporal Personal Safety Analysis', 'How safe streets feel at different times of day',
      !anySafetyData
        ? waitingMsg('Shows once roads have personal safety ratings.')
        : `<div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">${safetySlotStats.map(safetySlotRow).join('')}</div>
           <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-semibold text-audit-slate">${lightLegendHtml}</div>
           ${dayNightHtml}
           <p class="text-[11px] text-audit-muted">Personal safety is the average of eyes on street and lighting (eyes on street alone when lighting is "Can't tell"). Values are medians of individual ratings in each timing slot.</p>`);

    const rankedRoads = safeSegments
      .filter(seg => {
        if (!seg) return false;
        const sc = hasRecordedScore(seg.overallMedian) ? Number(seg.overallMedian) : null;
        if (analysisTierFilter === 'good') return sc !== null && sc >= 70;
        if (analysisTierFilter === 'moderate') return sc !== null && sc >= 40 && sc < 70;
        if (analysisTierFilter === 'poor') return sc !== null && sc < 40;
        return true;
      })
      .sort((a, b) => {
        const sa = hasRecordedScore(a.overallMedian) ? Number(a.overallMedian) : -1;
        const sb = hasRecordedScore(b.overallMedian) ? Number(b.overallMedian) : -1;
        if (analysisSortKey === 'score-asc') return sa - sb;
        if (analysisSortKey === 'submissions-desc') return (b.submissionCount || 0) - (a.submissionCount || 0);
        if (analysisSortKey === 'name-asc') return String(a.roadName || '').localeCompare(String(b.roadName || ''));
        return sb - sa;
      });

    const kpiCardsHtml = `
      <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4">
          <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted flex items-center">Citywide Walkability Score${hintIcon('The median score of every rated road. Half the roads score above it and half below.')}</div>
          <div class="text-2xl font-extrabold tabular-nums mt-1" style="color:${scoreToColorHex(overallMedian)}">
            ${hasRecordedScore(overallMedian) ? `${Number(overallMedian).toFixed(1)} <span class="text-xs font-semibold text-audit-muted">/ 100</span>` : '—'}
          </div>
          <div class="text-[11px] text-audit-muted mt-1 tabular-nums">Median score across ${totalSubmissions} rating(s)</div>
        </div>

        <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4">
          <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted">Roads audited</div>
          <div class="text-2xl font-extrabold text-audit-ink tabular-nums mt-1">
            ${auditedRoadsCount}
          </div>
          <div class="text-[11px] text-audit-muted mt-1 tabular-nums">${lengthDisplay} total route length</div>
        </div>

        <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4">
          <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted flex items-center">Walkable Roads (70+ score)${hintIcon('Roads whose median score is 70 or more, the "Good" band.')}</div>
          <div class="text-2xl font-extrabold text-emerald-700 tabular-nums mt-1">
            ${goodRoadsCount} <span class="text-xs font-semibold text-audit-muted">/ ${auditedRoadsCount || 0}</span>
          </div>
          <div class="text-[11px] text-audit-muted mt-1 tabular-nums">${moderateRoadsCount} moderate · ${poorRoadsCount} poor (&lt; 40)</div>
        </div>

        <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4">
          <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted">Ratings received</div>
          <div class="text-2xl font-extrabold text-audit-ink tabular-nums mt-1">
            ${totalSubmissions}
          </div>
          <div class="text-[11px] text-audit-muted mt-1 tabular-nums">Scored on ${PARAMETERS.length} parameters</div>
        </div>
      </div>
    `;

    const paramRowsHtml = paramStats.map(p => {
      const hasMed = hasRecordedScore(p.median);
      const color = hasMed ? scoreToColorHex(p.median) : '#94A3B8';
      const pctWidth = hasMed ? Math.max(0, Math.min(100, Number(p.median))) : 0;
      const weightTooltip = `Weight: ${p.weight}%`;
      return `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-bold text-audit-ink truncate">${escapeHtml(p.name)}</span>
              <span title="${escapeAttr(weightTooltip)}" aria-label="${escapeAttr(weightTooltip)}" class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-audit-slate tabular-nums shrink-0 cursor-help">${p.weight}%</span>
            </div>
            <div class="flex items-center gap-3 shrink-0 tabular-nums">
              <span class="text-[11px] text-audit-muted">Mean ${hasRecordedScore(p.mean) ? `${Number(p.mean).toFixed(1)} / 100` : '—'}</span>
              <span class="font-extrabold text-sm" style="color:${color}">${hasMed ? `${Number(p.median).toFixed(1)} / 100` : '—'}</span>
            </div>
          </div>
          <div class="w-full h-2.5 rounded-full bg-gray-100 overflow-hidden">
            <div class="h-full rounded-full transition-all" style="width:${pctWidth}%; background-color:${color}"></div>
          </div>
        </div>
      `;
    }).join('');

    const slotCardsHtml = slotStats.map(s => {
      const hasMed = hasRecordedScore(s.median);
      const color = hasMed ? scoreToColorHex(s.median) : '#94A3B8';
      return `
        <div class="rounded-xl border border-audit-line bg-gray-50/70 p-3 space-y-1">
          <div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">${escapeHtml(s.label)}</div>
          <div class="text-xl font-extrabold tabular-nums" style="color:${color}">
            ${hasMed ? `${Number(s.median).toFixed(1)} / 100` : '—'}
          </div>
          <div class="text-[11px] text-audit-muted tabular-nums">${s.count} submission(s)</div>
        </div>
      `;
    }).join('');

    const zoningRowsHtml = zoningStats.map(z => {
      const hasMed = hasRecordedScore(z.median);
      const color = hasMed ? scoreToColorHex(z.median) : '#94A3B8';
      return `
        <div class="flex items-center justify-between py-2 border-b border-gray-100 last:border-b-0 text-xs">
          <div>
            <span class="font-bold text-audit-ink">${escapeHtml(z.zoning)}</span>
            <span class="text-[11px] text-audit-muted ml-1.5 tabular-nums">(${z.count} road${z.count === 1 ? '' : 's'})</span>
          </div>
          <span class="font-extrabold tabular-nums" style="color:${color}">
            ${hasMed ? `${Number(z.median).toFixed(1)} / 100` : '—'}
          </span>
        </div>
      `;
    }).join('');

    const densityRowsHtml = densityStats.map(d => {
      const hasMed = hasRecordedScore(d.median);
      const color = hasMed ? scoreToColorHex(d.median) : '#94A3B8';
      return `
        <div class="flex items-center justify-between py-2 border-b border-gray-100 last:border-b-0 text-xs">
          <div>
            <span class="font-bold text-audit-ink">${escapeHtml(d.density)}</span>
            <span class="text-[11px] text-audit-muted ml-1.5 tabular-nums">(${d.count} road${d.count === 1 ? '' : 's'})</span>
          </div>
          <span class="font-extrabold tabular-nums" style="color:${color}">
            ${hasMed ? `${Number(d.median).toFixed(1)} / 100` : '—'}
          </span>
        </div>
      `;
    }).join('');

    const tierButtons = [
      { id: 'all', label: 'All Roads' },
      { id: 'good', label: 'Good (70+)' },
      { id: 'moderate', label: 'Moderate (40–69.9)' },
      { id: 'poor', label: 'Poor (<40)' }
    ];

    const tierButtonsHtml = tierButtons.map(btn => {
      const active = analysisTierFilter === btn.id;
      return `
        <button type="button" onclick="setAnalysisTierFilter('${btn.id}')"
          class="px-3 py-1.5 rounded-xl text-xs font-bold transition ${
            active
              ? 'bg-audit-accent text-audit-ink font-extrabold'
              : 'bg-gray-100 text-audit-slate hover:bg-gray-200'
          }">
          ${btn.label}
        </button>
      `;
    }).join('');

    const rankedRoadsHtml = rankedRoads.length === 0
      ? `<div class="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-5 text-center text-xs text-audit-muted">No audited roads available for the selected filter.</div>`
      : `
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr class="border-b border-audit-line text-[11px] font-extrabold uppercase tracking-wider text-audit-muted bg-gray-50/70">
                <th class="py-2.5 px-3">Rank</th>
                <th class="py-2.5 px-3">Road &amp; Ward</th>
                <th class="py-2.5 px-3">Zoning &amp; Density</th>
                <th class="py-2.5 px-3">Submissions</th>
                <th class="py-2.5 px-3 text-right">Median Score</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100">
              ${rankedRoads.map((seg, idx) => {
                const sc = hasRecordedScore(seg.overallMedian) ? Number(seg.overallMedian) : null;
                const color = scoreToColorHex(sc);
                return `
                  <tr class="hover:bg-gray-50/80 transition">
                    <td class="py-3 px-3 font-bold text-audit-muted">#${idx + 1}</td>
                    <td class="py-3 px-3">
                      <div class="font-bold text-audit-ink">${escapeHtml(seg.roadName)}</div>
                      <div class="text-[11px] text-audit-muted">${escapeHtml(seg.locality)} · Road #${escapeHtml(seg.roadId)}</div>
                    </td>
                    <td class="py-3 px-3 text-audit-slate">
                      ${escapeHtml(seg.zoning)} · ${escapeHtml(seg.density)}
                    </td>
                    <td class="py-3 px-3 font-semibold text-audit-ink">
                      ${seg.submissionCount}
                    </td>
                    <td class="py-3 px-3 text-right font-extrabold text-sm" style="color:${color}">
                      ${sc !== null ? `${sc.toFixed(1)} / 100` : '—'}
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;

    const tabBtn = (id, label, n) => `<button type="button" role="tab" aria-selected="${analysisTab === id}" onclick="setAnalysisTab('${id}')" class="saved-tab-btn">${label}<span class="tabular-nums text-[11px] font-semibold opacity-70">${n}</span></button>`;
    const liveJunctions = (typeof allJunctions !== 'undefined' ? allJunctions : []).filter(j => !j.stale && hasRecordedScore(j.median)).length;
    const tabsHtml = `<div role="tablist" aria-label="Streets or junctions" class="inline-flex rounded-xl bg-white p-1 border border-audit-line shadow-xs">
        ${tabBtn('streets', 'Streets', allSegments.filter(sg => hasRecordedScore(sg.overallMedian)).length)}${tabBtn('junctions', 'Junctions', liveJunctions)}</div>`;
    if (analysisTab === 'junctions') {
      const ins = junctionInsightsHtml(cardShell, waitingMsg);
      container.innerHTML = `${tabsHtml}
      ${junctionAnalysisHtml(cardShell, waitingMsg)}
      ${ins.top}
      ${junctionNeighbourhoodHtml(cardShell, waitingMsg)}
      ${ins.bottom}
      ${junctionRankingHtml()}`;
      return;
    }
    container.innerHTML = `${tabsHtml}
      ${kpiCardsHtml}

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
        ${spreadHtml}
        ${extremesHtml}
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        <div class="lg:col-span-7 bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-4">
          <div class="flex items-center justify-between gap-2">
            <div>
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">What we look at</span>
              <h3 class="text-sm sm:text-base font-bold text-audit-ink">Scores across different parameters</h3>
            </div>
            <span class="text-xs font-bold text-audit-muted tabular-nums">0–100</span>
          </div>
          <div class="space-y-3.5">${paramRowsHtml}</div>
        </div>

        <div class="lg:col-span-5 space-y-5">
          <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-3">
            <div>
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Time of day</span>
              <h3 class="text-sm sm:text-base font-bold text-audit-ink">Does the time of day change the score?</h3>
            </div>
            <div class="grid grid-cols-2 gap-2.5">${slotCardsHtml}</div>
          </div>

          <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-4">
            <div>
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Type of area</span>
              <h3 class="text-sm sm:text-base font-bold text-audit-ink">How zoning and density affect scores</h3>
            </div>
            <div>
              <div class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted mb-1">By zoning</div>
              <div>${zoningRowsHtml}</div>
            </div>
            <div>
              <div class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted mb-1">By density</div>
              <div>${densityRowsHtml}</div>
            </div>
          </div>
        </div>
      </div>

      ${temporalSafetyHtml}

      ${seasonHtml}

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        <div class="lg:col-span-7">${neighbourhoodHtml}</div>
        <div class="lg:col-span-5 space-y-5">${accLitHtml}${trendHtml}</div>
      </div>

      <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-4">
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Road ranking</span>
            <h3 class="text-sm sm:text-base font-bold text-audit-ink">Which roads are best and worst to walk</h3>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <div class="flex flex-wrap items-center gap-1.5">${tierButtonsHtml}</div>
            <select aria-label="Sort ranked roads" onchange="setAnalysisSort(this.value)"
              class="rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-xs font-bold text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent">
              <option value="score-desc" ${analysisSortKey === 'score-desc' ? 'selected' : ''}>Highest Score First</option>
              <option value="score-asc" ${analysisSortKey === 'score-asc' ? 'selected' : ''}>Lowest Score First</option>
              <option value="submissions-desc" ${analysisSortKey === 'submissions-desc' ? 'selected' : ''}>Most Submissions</option>
              <option value="name-asc" ${analysisSortKey === 'name-asc' ? 'selected' : ''}>Road Name (A–Z)</option>
            </select>
          </div>
        </div>
        ${rankedRoadsHtml}
      </div>
    `;
  } catch (err) {
    surfaceRuntimeError('Analysis View', err);
  }
}

// =======================================================================
// 11B. ACCOUNT: SIGN IN / SIGN UP, MY CONTRIBUTIONS DASHBOARD & ADMIN PANEL
// =======================================================================

let accountAuthTab = 'signin';
let adminUsersState = 'idle';        // idle | loading | ok | error
let adminUsersCache = [];
let adminUsersError = '';
let adminUserQuery = '';

function setAccountAuthTab(tab) {
  accountAuthTab = tab === 'signup' ? 'signup' : 'signin';
  renderAccountView();
}

async function submitAccountSignIn(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  const email = String(byId('acct-email')?.value || '').trim();
  const password = String(byId('acct-password')?.value || '');
  const btn = byId('acct-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Signing in…'; }
  const ok = await performEmailPasswordSignIn(email, password);
  if (!ok && btn) { btn.disabled = false; btn.textContent = 'Sign in'; }
  if (ok) renderAccountView();
}

async function submitAccountSignUp(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  const name = String(byId('acct-username')?.value || '').trim();
  const email = String(byId('acct-email')?.value || '').trim();
  const password = String(byId('acct-password')?.value || '');
  const lang = String(byId('acct-lang')?.value || window.sowI18n?.lang || 'en');
  const btn = byId('acct-submit-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Creating account…'; }
  const ok = await signUpWithEmail(name, email, password, lang);
  if (btn) { btn.disabled = false; btn.textContent = 'Create account'; }
  if (ok && !isSignedIn()) {
    accountAuthTab = 'signin';
    renderAccountView();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) {}
  } else if (ok) {
    renderAccountView();
  }
}

function formatKm(meters) {
  const m = Number(meters) || 0;
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km`;
}

// Everything on the contributions dashboard is worked out from the submissions already loaded.
function computeContributionStats(uid) {
  const all = loadSavedSubmissions().map(item => item.submission).filter(Boolean);
  const mine = all.filter(sub => sub.userId && sub.userId === uid);
  const roadIds = new Set(mine.map(sub => String(sub.roadId)).filter(id => id && id !== 'null'));

  const pathLen = sub => computePathLengthMeters(normalizePathCoords(sub.pathCoords, sub.startCoord, sub.stopCoord)) || 0;
  const lengthByRoad = new Map();
  mine.forEach(sub => {
    const k = String(sub.roadId);
    const seg = (allSegments || []).find(s => String(s.roadId) === k);
    lengthByRoad.set(k, seg && Number.isFinite(Number(seg.lengthMeters)) ? Number(seg.lengthMeters) : pathLen(sub));
  });
  const uniqueMeters = Array.from(lengthByRoad.values()).reduce((a, b) => a + b, 0);
  const totalMeters = mine.reduce((a, sub) => a + pathLen(sub), 0);

  const neighbourhoods = new Set(mine.map(sub => canonicalNeighbourhood(sub.locality)).filter(Boolean));
  const slots = new Set(mine.map(sub => sub.timingSlot).filter(Boolean));
  const afterDark = mine.filter(sub => sub.timingSlot === 'evening' || sub.timingSlot === 'night').length
    + (typeof junctionRatings !== 'undefined' ? junctionRatings : []).filter(r => r.userId === uid && (r.timingSlot === 'evening' || r.timingSlot === 'night')).length;
  // Junction ratings count too
  const myJunctions = (typeof junctionRatings !== 'undefined' ? junctionRatings : []).filter(r => r.userId && r.userId === uid);
  const junctionIds = new Set(myJunctions.map(r => String(r.junctionId)).filter(id => id && id !== 'null'));
  const activeDays = new Set(mine.map(sub => sub.auditDate).concat(myJunctions.map(r => r.auditDate)).filter(Boolean));
  const lastDate = mine.map(sub => sub.auditDate || '').concat(myJunctions.map(r => r.auditDate || '')).sort().pop() || '';

  // Roads this person put on the map (their audit is the earliest on that road)
  let roadsMapped = 0;
  roadIds.forEach(rid => {
    const onRoad = all.filter(sub => String(sub.roadId) === rid)
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    if (onRoad[0] && onRoad[0].userId === uid) roadsMapped += 1;
  });

  const scores = mine.map(sub => computeSubmissionWeightedScore(sub)).filter(v => hasRecordedScore(v)).map(Number);

  // Rank among everyone who submitted with an account (same order as the leaderboard)
  const standing = leaderboardRankFor(uid);

  return {
    mine,
    reviews: mine.length,
    roads: roadIds.size,
    uniqueMeters,
    totalMeters,
    neighbourhoods: neighbourhoods.size,
    neighbourhoodNames: Array.from(neighbourhoods).sort(),
    slots,
    afterDark,
    activeDays: activeDays.size,
    lastDate,
    roadsMapped,
    medianScoreGiven: computeMedian(scores),
    rank: standing.rank,
    contributors: standing.contributors,
    junctions: junctionIds.size,
    junctionReviews: myJunctions.length,
    totalAudits: mine.length + myJunctions.length,
    cityShare: all.length ? mine.length / all.length : 0
  };
}

function buildMilestones(st) {
  return [
    { id: 'first', icon: '👣', title: 'First steps', desc: 'Submit your first audit', value: st.reviews, goal: 1 },
    { id: 'regular', icon: '🛣️', title: 'Street regular', desc: 'Review 5 different roads', value: st.roads, goal: 5 },
    { id: 'warrior', icon: '🏅', title: 'Road warrior', desc: 'Review 25 different roads', value: st.roads, goal: 25 },
    { id: 'km5', icon: '📏', title: '5 km of streets', desc: 'Review 5 km of distinct roads', value: Math.round(st.uniqueMeters / 100) / 10, goal: 5, unit: 'km' },
    { id: 'pathfinder', icon: '🧭', title: 'Pathfinder', desc: 'Be the first to audit a road', value: st.roadsMapped, goal: 1 },
    { id: 'night', icon: '🌙', title: 'Night owl', desc: 'Audit a road in the evening or at night', value: st.afterDark, goal: 1 },
    { id: 'clock', icon: '🕓', title: 'Around the clock', desc: 'Audit in all 4 timing slots', value: st.slots.size, goal: 4 },
    { id: 'explorer', icon: '🗺️', title: 'Explorer', desc: 'Audit in 5 neighbourhoods', value: st.neighbourhoods, goal: 5 }
  ].map(m => ({ ...m, done: m.value >= m.goal, pct: Math.max(0, Math.min(100, (m.value / m.goal) * 100)) }));
}

function renderAccountView() {
  const container = byId('account-container');
  if (!container) return;
  renderHeaderAccountButton();
  const heading = byId('account-view-heading');
  const kicker = byId('account-view-kicker');

  if (!isSupabaseReady()) {
    if (heading) heading.textContent = 'Accounts are unavailable right now.';
    container.innerHTML = `
      <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-5 text-sm text-audit-slate">
        The database is not connected, so sign-in is switched off. You can still submit ratings; they are kept in this browser.
      </div>`;
    return;
  }

  if (passwordRecoveryMode) {
    if (kicker) kicker.textContent = 'Account';
    if (heading) heading.textContent = 'Choose a new password.';
    container.innerHTML = `
      <form onsubmit="event.preventDefault(); setNewPassword(byId('acct-new-password').value)" class="bg-white rounded-2xl border border-audit-line shadow-xs p-5 sm:p-6 max-w-md space-y-3">
        <label for="acct-new-password" class="block text-xs font-bold uppercase tracking-wider text-audit-slate">New password</label>
        <input id="acct-new-password" type="password" autocomplete="new-password" minlength="8" required
          class="w-full rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent" />
        ${passwordToolsHtml('acct-new-password', true)}
        <button type="submit" class="w-full px-4 py-2.5 rounded-xl text-sm font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Save new password</button>
      </form>`;
    return;
  }

  if (!isSignedIn() && pendingConfirmEmail) {
    if (kicker) kicker.textContent = 'Account';
    if (heading) heading.textContent = 'One more step: confirm your email.';
    container.innerHTML = pendingConfirmationHtml();
    return;
  }

  if (!isSignedIn()) {
    if (kicker) kicker.textContent = 'Account';
    if (heading) heading.textContent = 'Sign in to track what you contribute.';
    const isSignup = accountAuthTab === 'signup';
    container.innerHTML = `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
        <div class="lg:col-span-6 bg-white rounded-2xl border border-audit-line shadow-xs p-5 sm:p-6 space-y-4">
          <div class="inline-flex rounded-xl bg-gray-100 p-1 border border-audit-line" role="tablist" aria-label="Sign in or create account">
            <button type="button" role="tab" aria-selected="${!isSignup}" onclick="setAccountAuthTab('signin')"
              class="px-3.5 py-1.5 rounded-lg text-xs transition ${!isSignup ? 'font-extrabold bg-audit-accent text-audit-ink' : 'font-semibold text-audit-slate hover:bg-white/70'}">Sign in</button>
            <button type="button" role="tab" aria-selected="${isSignup}" onclick="setAccountAuthTab('signup')"
              class="px-3.5 py-1.5 rounded-lg text-xs transition ${isSignup ? 'font-extrabold bg-audit-accent text-audit-ink' : 'font-semibold text-audit-slate hover:bg-white/70'}">Create account</button>
          </div>

          <form onsubmit="${isSignup ? 'submitAccountSignUp(event)' : 'submitAccountSignIn(event)'}" class="space-y-3">
            ${isSignup ? `
              <div>
                <label for="acct-username" class="block text-xs font-bold uppercase tracking-wider text-audit-slate mb-1.5">Username</label>
                <div class="relative">
                  <span class="absolute left-3.5 top-2.5 text-sm font-bold text-audit-muted" aria-hidden="true">@</span>
                  <input id="acct-username" type="text" required minlength="3" maxlength="20" autocomplete="username" autocapitalize="none" spellcheck="false"
                    placeholder="e.g. priya_walks" oninput="onUsernameInput(this, 'acct-username-hint')"
                    class="w-full rounded-xl border border-gray-300 bg-white pl-8 pr-3.5 py-2.5 text-sm text-audit-ink placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-audit-accent" />
                </div>
                <div id="acct-username-hint" class="mt-1 text-[11px] text-audit-muted">3–20 letters, numbers or underscores. Shown on your audits and dashboard.</div>
              </div>` : ''}
            <div>
              <label for="acct-email" class="block text-xs font-bold uppercase tracking-wider text-audit-slate mb-1.5">Email</label>
              <input id="acct-email" type="email" required autocomplete="email"
                class="w-full rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent" />
            </div>
            <div>
              <div class="flex items-center justify-between mb-1.5">
                <label for="acct-password" class="block text-xs font-bold uppercase tracking-wider text-audit-slate">Password</label>
                ${!isSignup ? `<button type="button" onclick="sendPasswordReset(String(byId('acct-email')?.value || '').trim())" class="text-[11px] font-bold text-audit-slate underline">Forgot password?</button>` : ''}
              </div>
              <input id="acct-password" type="password" required ${isSignup ? 'minlength="8" autocomplete="new-password" placeholder="At least 8 characters"' : 'autocomplete="current-password"'}
                class="w-full rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-audit-ink placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-audit-accent" />
              ${passwordToolsHtml('acct-password', isSignup)}
            </div>
            ${isSignup ? `<div>
              <label for="acct-lang" class="block text-xs font-bold uppercase tracking-wider text-audit-slate mb-1.5">Language for the site</label>
              <select id="acct-lang" data-no-i18n onchange="window.sowI18n && sowI18n.setLang(this.value)"
                class="w-full rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent">
                ${(window.sowI18n?.LANGS || [{ id: 'en', name: 'English' }]).map(l => `<option value="${l.id}"${l.id === (window.sowI18n?.lang || 'en') ? ' selected' : ''}>${l.name}</option>`).join('')}
              </select>
              <div class="mt-1 text-[11px] text-audit-muted">The site opens in this language whenever you sign in. You can change it any time from the menu.</div>
            </div>` : ''}
            <button id="acct-submit-btn" type="submit"
              class="w-full px-4 py-2.5 rounded-xl text-sm font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition disabled:opacity-60 disabled:cursor-wait">
              ${isSignup ? 'Create account' : 'Sign in'}
            </button>
            ${isSignup ? `<p class="text-[11px] text-audit-muted leading-5">By creating an account you agree to the <button type="button" onclick="switchView('terms')" class="font-bold text-audit-ink underline">Terms of use</button>. We store only your email and username; see the <button type="button" onclick="switchView('privacy')" class="font-bold text-audit-ink underline">Privacy policy</button>.</p>` : ''}
          </form>

          <p class="text-[11px] text-audit-muted">
            ${isSignup ? 'Already have an account?' : 'New here?'}
            <button type="button" onclick="setAccountAuthTab('${isSignup ? 'signin' : 'signup'}')" class="font-bold text-audit-ink underline">${isSignup ? 'Sign in' : 'Create a free account'}</button>
          </p>
        </div>

        <div class="lg:col-span-6 space-y-4">
          <div class="bg-audit-ink text-white rounded-2xl p-5 sm:p-6 space-y-3">
            <div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-accent">Why sign up</div>
            <h3 class="text-base sm:text-lg font-extrabold">See the difference your walks make</h3>
            <ul class="space-y-2 text-xs sm:text-sm text-gray-200">
              <li class="flex gap-2"><span class="text-audit-accent font-extrabold">✓</span>Track roads reviewed and kilometres covered</li>
              <li class="flex gap-2"><span class="text-audit-accent font-extrabold">✓</span>Earn milestones like Pathfinder, Night owl and Explorer</li>
              <li class="flex gap-2"><span class="text-audit-accent font-extrabold">✓</span>See your rank among contributors and your share of the city's data</li>
              <li class="flex gap-2"><span class="text-audit-accent font-extrabold">✓</span>Your username is filled in as reviewer automatically</li>
            </ul>
          </div>
          <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-5 space-y-2">
            <div class="text-sm font-extrabold text-audit-ink">No account? No problem.</div>
            <p class="text-xs text-audit-slate">Anyone can submit a rating without signing in. Audits submitted without an account are not added to a dashboard.</p>
            <button type="button" onclick="switchAppMode('audit')" class="mt-1 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-audit-ink text-audit-accent hover:bg-gray-800 transition">Submit an audit without an account →</button>
          </div>
        </div>
      </div>`;
    return;
  }

  // ---------- Signed in: contributions dashboard ----------
  const name = currentUserDisplayName();
  const email = String(currentAuthSession.user.email || '');
  const admin = canModerate();
  if (kicker) kicker.textContent = isAdminUser() ? 'Admin' : isModeratorUser() ? 'Moderator' : 'My contributions';
  if (heading) heading.textContent = `Hi @${name}, here is what you have added.`;

  if (isInitialDataLoading) {
    container.innerHTML = loadingBlockHtml('Loading your contributions…');
    return;
  }

  const st = computeContributionStats(currentUserId());
  const milestones = buildMilestones(st);
  const doneCount = milestones.filter(m => m.done).length;
  const nextMilestone = milestones.filter(m => !m.done).sort((a, b) => b.pct - a.pct)[0] || null;

  const TILE_HINTS = {
    'Kilometres reviewed': 'Length of the different roads you have rated. Rating the same road again counts once here.',
    'New roads added': 'Roads that had no ratings at all until yours.',
    'Contributor rank': 'Your place among everyone with an account, by roads rated, then kilometres, then ratings.',
    'After-dark audits': 'Ratings made in the evening or at night. They show how safe streets feel after dark.',
    'Share of city data': 'Your share of all ratings on the map.'
  };
  const statTile = (label, value, sub) => `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4">
      <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted flex items-center">${label}${TILE_HINTS[label] ? hintIcon(TILE_HINTS[label]) : ''}</div>
      <div class="text-2xl font-extrabold text-audit-ink tabular-nums mt-1">${value}</div>
      <div class="text-[11px] text-audit-muted mt-1 tabular-nums">${sub}</div>
    </div>`;

  const slotChips = TIMING_SLOTS.map(sl => {
    const on = st.slots.has(sl.id);
    return `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${on ? 'bg-audit-accent text-audit-ink' : 'bg-gray-100 text-audit-muted'}">${escapeHtml(sl.label)}</span>`;
  }).join('');

  const milestoneHtml = milestones.map(m => `
    <div class="rounded-xl border ${m.done ? 'border-audit-accent bg-audit-accentSoft/70' : 'border-audit-line bg-gray-50/70'} p-3 space-y-1.5">
      <div class="flex items-center gap-2">
        <span class="text-lg leading-none ${m.done ? '' : 'grayscale opacity-60'}" aria-hidden="true">${m.icon}</span>
        <span class="text-xs font-extrabold text-audit-ink">${escapeHtml(m.title)}</span>
        ${m.done ? '<span class="ml-auto text-[10px] font-extrabold text-emerald-700">✓ Earned</span>' : ''}
      </div>
      <div class="text-[11px] text-audit-slate">${escapeHtml(m.desc)}</div>
      ${m.done ? '' : `
        <div class="w-full h-1.5 rounded-full bg-gray-200 overflow-hidden"><div class="h-full rounded-full bg-audit-ink" style="width:${m.pct}%"></div></div>
        <div class="text-[10px] text-audit-muted tabular-nums">${m.value}${m.unit ? ' ' + m.unit : ''} / ${m.goal}${m.unit ? ' ' + m.unit : ''}</div>`}
    </div>`).join('');

  const recent = st.mine.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 10);
  const recentHtml = recent.length === 0
    ? `<div class="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-5 text-center space-y-2">
         <div class="text-sm font-bold text-audit-ink">No audits on your account yet</div>
         <p class="text-xs text-audit-muted">Audits you submit while signed in will show up here.</p>
         <button type="button" onclick="switchAppMode('audit')" class="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Submit your first audit</button>
       </div>`
    : `<div class="divide-y divide-gray-100">${recent.map(sub => {
        const sc = computeSubmissionWeightedScore(sub);
        const slotLabel = TIMING_SLOTS.find(s => s.id === sub.timingSlot)?.label || sub.timingSlot || '';
        return `
          <div class="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div class="min-w-0">
              <div class="text-xs font-extrabold text-audit-ink truncate">${escapeHtml(sub.roadName || 'Road')}</div>
              <div class="text-[11px] text-audit-muted tabular-nums">${escapeHtml(formatReportDate(sub.auditDate))} · ${escapeHtml(slotLabel)} · ${escapeHtml(sub.locality || 'Mumbai')} · ${escapeHtml(sub.submissionId)}</div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="text-sm font-extrabold tabular-nums" style="color:${scoreToColorHex(sc)}">${formatScoreDisplay(sc)}</span>
              <button type="button" onclick="seeSubmissionOnMap('${escapeAttr(sub.submissionId)}')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Map</button>
              <button type="button" onclick="downloadReportCard('${escapeAttr(sub.submissionId)}')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">PDF</button>
            </div>
          </div>`;
      }).join('')}</div>`;

  const profileWarning = profileLoadState === 'missing-table'
    ? `<div class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950">The <strong>profiles</strong> table is missing in Supabase, so roles and display names are off. Run <strong>supabase-setup.sql</strong> in the Supabase SQL editor.</div>`
    : '';

  container.innerHTML = `
    ${profileWarning}
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-4">
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-12 h-12 rounded-2xl bg-audit-accent text-audit-ink flex items-center justify-center text-lg font-extrabold shrink-0">${escapeHtml((name[0] || 'U').toUpperCase())}</div>
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-base font-extrabold text-audit-ink truncate">@${escapeHtml(name)}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${admin ? 'bg-audit-ink text-audit-accent' : 'bg-gray-100 text-audit-slate'}">${admin ? 'Admin' : 'Contributor'}</span>
          </div>
          <div class="text-xs text-audit-muted truncate">${escapeHtml(email)}</div>
        </div>
      </div>
      <div class="flex flex-wrap items-start gap-2">
        <form onsubmit="event.preventDefault(); saveUsername(byId('acct-change-username').value)" class="flex flex-col gap-0.5">
          <div class="flex items-center gap-2">
            <label for="acct-change-username" class="sr-only">Username</label>
            <div class="relative">
              <span class="absolute left-2.5 top-1.5 text-xs font-bold text-audit-muted" aria-hidden="true">@</span>
              <input id="acct-change-username" type="text" maxlength="20" autocapitalize="none" spellcheck="false" value="${escapeAttr(name)}"
                oninput="onUsernameInput(this, 'acct-change-username-hint', '${escapeAttr(normalizeUsername(currentUserProfile?.username))}')"
                class="w-40 sm:w-48 rounded-lg border border-gray-300 bg-white pl-6 pr-2.5 py-1.5 text-xs text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent" />
            </div>
            <button type="submit" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Change username</button>
          </div>
          <div id="acct-change-username-hint" class="text-[11px] text-audit-muted"></div>
        </form>
        <button type="button" onclick="signOutCurrentUser()" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-audit-slate border border-gray-300 hover:bg-gray-50 transition">Sign out</button>
      </div>
      <label class="w-full md:pt-3 md:border-t md:border-gray-100 flex items-center gap-2 text-xs text-audit-slate cursor-pointer select-none">
        <input id="acct-leaderboard-toggle" type="checkbox" ${currentUserProfile?.showOnLeaderboard === false ? '' : 'checked'} onchange="setShowOnLeaderboard(this.checked)" class="w-4 h-4 accent-audit-ink" />
        <span>Show me on the public <button type="button" onclick="event.preventDefault(); openLeaderboard()" class="font-bold text-audit-ink underline">leaderboard</button> (only your username and totals)</span>
      </label>
    </div>

    <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
      ${statTile('Roads reviewed', st.roads, `${st.reviews} audit${st.reviews === 1 ? '' : 's'} submitted`)}
      ${statTile('Kilometres reviewed', formatKm(st.uniqueMeters), `${formatKm(st.totalMeters)} walked across all audits`)}
      ${statTile('New roads added', st.roadsMapped, 'Roads you were the first to audit')}
      ${statTile('Contributor rank', st.rank ? `#${st.rank}` : '—', `${st.rank ? `by roads, of ${st.contributors} contributor${st.contributors === 1 ? '' : 's'}` : 'Submit an audit to get ranked'} · <button type="button" onclick="openLeaderboard()" class="font-bold text-audit-ink underline">Leaderboard</button>`)}
      ${statTile('Neighbourhoods', st.neighbourhoods, st.neighbourhoodNames.slice(0, 3).map(escapeHtml).join(', ') || 'None yet')}
      ${statTile('After-dark audits', st.afterDark, 'Evening and night ratings are rare and valuable')}
      ${statTile('Active days', st.activeDays, (st.lastDate ? `Last audit ${escapeHtml(formatReportDate(st.lastDate))}` : 'No audits yet') + ` · ${(st.cityShare * 100).toFixed(st.cityShare > 0 && st.cityShare < 0.1 ? 1 : 0)}% of city street data`)}
      ${statTile('Junctions rated', st.junctions, st.junctionReviews ? `${st.junctionReviews} junction rating${st.junctionReviews === 1 ? '' : 's'}` : 'Rate how safe a junction is to cross')}
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
      <div class="lg:col-span-7 bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Milestones</span>
            <h3 class="text-sm sm:text-base font-bold text-audit-ink">${doneCount} of ${milestones.length} earned</h3>
          </div>
          <div class="flex items-center gap-1">${slotChips}</div>
        </div>
        ${nextMilestone ? `<div class="rounded-xl bg-audit-ink text-white px-3.5 py-2.5 text-xs"><span class="text-audit-accent font-extrabold">Next up:</span> ${escapeHtml(nextMilestone.title)} — ${escapeHtml(nextMilestone.desc.toLowerCase())}.</div>` : '<div class="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-950 font-semibold">Every milestone earned. Thank you!</div>'}
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">${milestoneHtml}</div>
      </div>
      <div class="lg:col-span-5 bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-2">
        <div>
          <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Recent audits</span>
          <h3 class="text-sm sm:text-base font-bold text-audit-ink">Your latest ${recent.length || ''} submission${recent.length === 1 ? '' : 's'}</h3>
        </div>
        ${recentHtml}
      </div>
    </div>

    ${buildCertificateCardHtml()}

    ${admin ? `<button type="button" onclick="openAdminTab('overview')" class="w-full text-left bg-white rounded-2xl border-2 border-audit-ink shadow-xs p-4 sm:p-5 flex items-center justify-between gap-3 hover:bg-gray-50"><span><span class="block text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">${isAdminUser() ? 'Admin tools' : 'Moderator tools'}</span><span class="block text-sm sm:text-base font-bold text-audit-ink">Flags, overlaps, neighbourhood names${isAdminUser() ? ' and people' : ''}</span></span><span class="text-xl" aria-hidden="true">→</span></button>` : ''}
  `;

  setTimeout(renderCertificatePreview, 0);
  if (admin && adminFlagsState === 'idle') loadAdminFlags();
}

function fmtScore1(v) {
  return hasRecordedScore(v) ? Number(v).toFixed(1) : '—';
}

// ---------- Contributor certificate (1080 x 1350, "Sticker" design) ----------
const CERT_W = 1080, CERT_H = 1350;
const CERT_SITE = 'www.walkingproject.org';
const CERT_C = { white: '#FFFFFF', y: '#FDC700', ink: '#25282D', g1: '#F2F3F5', g2: '#E3E5E8', g4: '#5F656D' };
// The milestone shown on the certificate: the hardest one earned so far
const CERT_MILESTONE_ORDER = ['warrior', 'km5', 'clock', 'explorer', 'regular', 'pathfinder', 'night', 'first'];
const CERT_MILESTONE_DONE_TEXT = {
  first: 'Submitted a first audit', regular: 'Reviewed 5 different roads', warrior: 'Reviewed 25 different roads',
  km5: 'Reviewed 5 km of streets', pathfinder: 'First to audit a road', night: 'Audited after dark',
  clock: 'Audited in all 4 timing slots', explorer: 'Audited in 5 neighbourhoods'
};

function certRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function certFont(ctx, size, weight = 800, spacing = 0) {
  ctx.font = `${weight} ${size}px "Open Sans", system-ui, sans-serif`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
}

function certFitText(ctx, text, x, y, maxW, size, weight = 800, minSize = 24) {
  let s = size;
  certFont(ctx, s, weight);
  while (ctx.measureText(text).width > maxW && s > minSize) { s -= 2; certFont(ctx, s, weight); }
  ctx.fillText(text, x, y);
}

function certWrap(ctx, text, x, y, maxW, lineH) {
  let line = '', yy = y;
  String(text).split(' ').forEach(w => {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) { ctx.fillText(line, x, yy); line = w; yy += lineH; }
    else line = test;
  });
  if (line) ctx.fillText(line, x, yy);
}

function certLogo(ctx, x, y, size) {
  ctx.fillStyle = CERT_C.y;
  certRoundRect(ctx, x, y, size, size, size * 0.24);
  ctx.fill();
  const p = size * 0.24, w = size - 2 * p, h = size - 2 * p;
  ctx.strokeStyle = CERT_C.ink; ctx.lineWidth = size * 0.07; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + p, y + p + h * 0.12); ctx.lineTo(x + p + w / 3, y + p); ctx.lineTo(x + p + 2 * w / 3, y + p + h * 0.12);
  ctx.lineTo(x + p + w, y + p); ctx.lineTo(x + p + w, y + p + h * 0.88); ctx.lineTo(x + p + 2 * w / 3, y + p + h);
  ctx.lineTo(x + p + w / 3, y + p + h * 0.88); ctx.lineTo(x + p, y + p + h); ctx.closePath(); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + p + w / 3, y + p); ctx.lineTo(x + p + w / 3, y + p + h * 0.88);
  ctx.moveTo(x + p + 2 * w / 3, y + p + h * 0.12); ctx.lineTo(x + p + 2 * w / 3, y + p + h);
  ctx.stroke();
}

// Splits a milestone title into at most two balanced lines for the sticker
function certSplitTitle(title) {
  const words = String(title).split(' ');
  if (words.length < 2) return [title];
  let best = [title], bestLen = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
    const len = Math.max(a.length, b.length);
    if (len < bestLen) { bestLen = len; best = [a, b]; }
  }
  return best;
}

function certSticker(ctx, cx, cy, r, rot, title, earned, total) {
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
  ctx.shadowColor = 'rgba(0,0,0,0.14)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
  ctx.beginPath();
  for (let i = 0; i <= 360; i += 3) {
    const a = i * Math.PI / 180, rr = r + Math.sin(a * 14) * 6;
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath(); ctx.fillStyle = CERT_C.y; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.setLineDash([6, 8]); ctx.strokeStyle = CERT_C.ink; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(0, 0, r - 18, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  ctx.textAlign = 'center'; ctx.fillStyle = CERT_C.ink;
  certFont(ctx, 18, 800, 3); ctx.fillText('MILESTONE', 0, -52);
  const lines = certSplitTitle(title);
  if (lines.length === 1) certFitText(ctx, lines[0], 0, 20, 2 * r - 70, 42, 800, 24);
  else { certFitText(ctx, lines[0], 0, -4, 2 * r - 70, 40, 800, 24); certFitText(ctx, lines[1], 0, 42, 2 * r - 80, 40, 800, 24); }
  certFont(ctx, 22, 700); ctx.fillText(`${earned} / ${total}`, 0, 84);
  ctx.restore(); ctx.textAlign = 'left';
}

// The Walking Project logo comes from the <img> in the info popup (one copy in the page)
let certLogoImagePromise = null;
function loadWalkingProjectLogo() {
  if (certLogoImagePromise) return certLogoImagePromise;
  certLogoImagePromise = new Promise(resolve => {
    const src = byId('walking-project-logo')?.src;
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
  return certLogoImagePromise;
}

// d: { username, milestoneTitle, earned, total, stats: [{label, value}] x6, rank, contributors, issued, logo }
function drawContributorCertificate(ctx, d) {
  const C = CERT_C;
  ctx.fillStyle = C.white; ctx.fillRect(0, 0, CERT_W, CERT_H);
  ctx.fillStyle = C.y; ctx.beginPath(); ctx.arc(1010, 120, 250, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = C.g1; ctx.beginPath(); ctx.arc(-60, 1310, 230, 0, Math.PI * 2); ctx.fill();

  const L = 72, R = CERT_W - 72, W = R - L;
  certLogo(ctx, L, 80, 60);
  ctx.textAlign = 'left'; ctx.fillStyle = C.ink; certFont(ctx, 25, 700, 0.3);
  ctx.fillText('Mumbai State of Walking', L + 80, 107);
  ctx.fillStyle = C.g4; certFont(ctx, 20, 400); ctx.fillText('Certificate of contribution', L + 80, 136);

  // Walking Project logo, top right, sitting on the yellow circle
  if (d.logo) {
    const lw = 230, lh = lw * (d.logo.naturalHeight / d.logo.naturalWidth);
    ctx.drawImage(d.logo, R - lw, 120 - lh / 2, lw, lh);
  }

  ctx.fillStyle = C.g4; certFont(ctx, 26, 400); ctx.fillText('Awarded to', L, 270);
  ctx.fillStyle = C.ink; certFitText(ctx, `@${d.username}`, L, 360, 620, 86, 800, 40);
  ctx.fillStyle = C.g4; certFont(ctx, 28, 400);
  certWrap(ctx, "for helping map how walkable Mumbai's streets are.", L, 420, 600, 40);

  certSticker(ctx, 860, 400, 150, 0.16, d.milestoneTitle, d.earned, d.total);

  const gy = 600, gap = 20, cw = (W - gap) / 2, ch = 156;
  d.stats.slice(0, 6).forEach((s, i) => {
    const x = L + (i % 2) * (cw + gap), y = gy + Math.floor(i / 2) * (ch + gap);
    const highlight = i === 1;
    ctx.fillStyle = highlight ? C.y : C.g1; certRoundRect(ctx, x, y, cw, ch, 30); ctx.fill();
    ctx.fillStyle = C.ink; certFitText(ctx, String(s.value), x + 36, y + 84, cw - 72, 58, 800, 30);
    ctx.fillStyle = highlight ? C.ink : C.g4; certFont(ctx, 22, 600); ctx.fillText(s.label, x + 36, y + 124);
  });

  ctx.setLineDash([14, 14]); ctx.strokeStyle = C.g2; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(L, 1180); ctx.lineTo(R, 1180); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = C.y; ctx.beginPath(); ctx.arc(R, 1180, 10, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = C.g4; certFont(ctx, 22, 400);
  ctx.fillText(`Issued ${d.issued}${d.rank ? ` · Contributor #${d.rank} of ${d.contributors}` : ''}`, L, 1240);
  ctx.textAlign = 'right'; ctx.fillText(CERT_SITE, R, 1240); ctx.textAlign = 'left';
}

function buildCertificateData() {
  if (!isSignedIn()) return null;
  const st = computeContributionStats(currentUserId());
  const milestones = buildMilestones(st);
  const earned = milestones.filter(m => m.done);
  if (!earned.length) return null;
  const topId = CERT_MILESTONE_ORDER.find(id => earned.some(m => m.id === id));
  const top = milestones.find(m => m.id === topId);
  return {
    username: currentUserDisplayName(),
    milestoneTitle: top.title,
    milestoneDone: CERT_MILESTONE_DONE_TEXT[top.id] || top.desc,
    earned: earned.length,
    total: milestones.length,
    stats: [
      { label: 'Roads reviewed', value: st.roads },
      { label: 'Km reviewed', value: formatKm(st.uniqueMeters) },
      { label: 'Audits', value: st.totalAudits },
      { label: 'Junctions rated', value: st.junctions },
      { label: 'New roads added', value: st.roadsMapped },
      { label: 'Neighbourhoods', value: st.neighbourhoods }
    ],
    rank: st.rank,
    contributors: st.contributors,
    issued: formatReportDate(getTodayIsoDate())
  };
}

async function renderCertificateCanvas() {
  const d = buildCertificateData();
  if (!d) return null;
  try {
    if (document.fonts && document.fonts.load) {
      await Promise.all([400, 600, 700, 800].map(w => document.fonts.load(`${w} 40px "Open Sans"`)));
    }
  } catch (_) {}
  d.logo = await loadWalkingProjectLogo();
  const canvas = document.createElement('canvas');
  canvas.width = CERT_W; canvas.height = CERT_H;
  drawContributorCertificate(canvas.getContext('2d'), d);
  return { canvas, data: d };
}

function certificateFileName(ext) {
  const safe = String(currentUserDisplayName() || 'contributor').replace(/[^a-z0-9_]/gi, '');
  return `walking-certificate-${safe}.${ext}`;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise(resolve => canvas.toBlob(b => resolve(b), type, quality));
}

async function downloadCertificate(format) {
  const out = await renderCertificateCanvas();
  if (!out) {
    showBanner('Submit your first audit while signed in to unlock your certificate.', 'info', 4500);
    return;
  }
  const isJpeg = format === 'jpeg';
  const blob = await canvasToBlob(out.canvas, isJpeg ? 'image/jpeg' : 'image/png', 0.92);
  if (!blob) {
    showBanner('Could not create the image in this browser.', 'warn', 4500);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = certificateFileName(isJpeg ? 'jpg' : 'png');
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function shareCertificate() {
  const out = await renderCertificateCanvas();
  if (!out) return;
  const blob = await canvasToBlob(out.canvas, 'image/png');
  const file = blob ? new File([blob], certificateFileName('png'), { type: 'image/png' }) : null;
  try {
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'My Mumbai State of Walking certificate' });
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  }
  downloadCertificate('png');
}

function canShareFiles() {
  try {
    const probe = new File([new Blob(['x'], { type: 'image/png' })], 'x.png', { type: 'image/png' });
    return Boolean(navigator.canShare && navigator.canShare({ files: [probe] }));
  } catch (_) {
    return false;
  }
}

function buildCertificateCardHtml() {
  const d = buildCertificateData();
  if (!d) {
    return `
      <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4">
        <div class="w-24 h-28 rounded-xl bg-gray-100 border border-dashed border-gray-300 flex items-center justify-center text-2xl shrink-0" aria-hidden="true">🔒</div>
        <div>
          <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Your certificate</span>
          <h3 class="text-sm sm:text-base font-bold text-audit-ink">Unlocks with your first audit</h3>
          <p class="text-xs text-audit-slate mt-1">Submit a rating while signed in to get a shareable certificate with your milestone and stats.</p>
        </div>
      </div>`;
  }
  return `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row gap-5 sm:items-center">
      <div class="shrink-0 self-center sm:self-auto">
        <div id="certificate-preview" class="w-48 sm:w-56 rounded-xl overflow-hidden border border-audit-line bg-gray-100 shadow-lg" style="aspect-ratio: 1080 / 1350">
          <div class="w-full h-full flex items-center justify-center"><span class="sw-spinner"></span></div>
        </div>
      </div>
      <div class="space-y-3 min-w-0">
        <div>
          <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Your certificate</span>
          <h3 class="text-sm sm:text-base font-bold text-audit-ink">Milestone: ${escapeHtml(d.milestoneTitle)} · ${d.earned} of ${d.total}</h3>
          <p class="text-xs text-audit-slate mt-1">A 1080 × 1350 image with your username, milestone and key stats, sized for Instagram and WhatsApp. It updates as you earn more milestones.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" onclick="downloadCertificate('png')" class="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Download PNG</button>
          <button type="button" onclick="downloadCertificate('jpeg')" class="px-3.5 py-2 rounded-xl text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Download JPEG</button>
          ${canShareFiles() ? `<button type="button" onclick="shareCertificate()" class="px-3.5 py-2 rounded-xl text-xs font-bold bg-audit-ink text-audit-accent hover:bg-gray-800 transition">Share</button>` : ''}
        </div>
      </div>
    </div>`;
}

async function renderCertificatePreview() {
  const holder = byId('certificate-preview');
  if (!holder) return;
  const out = await renderCertificateCanvas();
  if (!out || !byId('certificate-preview')) return;
  byId('certificate-preview').innerHTML = `<img src="${out.canvas.toDataURL('image/png')}" alt="Your certificate of contribution" class="w-full h-full block" />`;
}


// ---- Admin: neighbourhood suggestions and moving ratings between neighbourhood names ----
let nbSugState = 'idle', nbSugError = '', nbSuggestions = [];
async function loadNbSuggestions() {
  if (!isAdminUser() || !isSupabaseReady()) return;
  nbSugState = 'loading'; refreshNbAdmin();
  try {
    const { data, error } = await supabaseClient.from('neighbourhood_suggestions').select('*').eq('status', 'pending').order('created_at', { ascending: true });
    if (error) throw error;
    nbSuggestions = Array.isArray(data) ? data : [];
    nbSugState = 'ok';
  } catch (err) {
    nbSugState = 'error';
    nbSugError = /does not exist|schema cache|neighbourhood_suggestions/i.test(String(err?.message || '')) ? 'The neighbourhood_suggestions table is not set up yet.' : describeSupabaseError(err);
  }
  refreshNbAdmin();
}
function refreshNbAdmin() {
  const slot = byId('admin-nb-slot');
  if (slot) slot.innerHTML = buildAdminNbHtml();
  const badge = byId('admin-nb-count');
  if (badge) {
    const on = nbSugState === 'ok' && nbSuggestions.length > 0;
    badge.textContent = on ? String(nbSuggestions.length) : '';
    badge.classList.toggle('hidden', !on);
  }
}
// Road ratings grouped by neighbourhood name as typed (same spelling rules as the list)
function nbNamesInUse() {
  const by = new Map();
  const add = raw => {
    const loc = String(raw || '').trim();
    const key = neighbourhoodKey(loc);
    if (!key) return;
    if (!by.has(key)) by.set(key, { key, name: loc, count: 0 });
    by.get(key).count += 1;
  };
  loadSavedSubmissions().forEach(item => add(item.submission?.locality));
  (junctionRatings || []).forEach(r => add(r.locality));
  return Array.from(by.values()).sort((a, b) => a.name.localeCompare(b.name));
}
function buildAdminNbHtml() {
  if (nbSugState === 'loading' || nbSugState === 'idle') return '<div class="py-3 flex items-center justify-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Loading suggestions…</div>';
  const used = nbNamesInUse();
  const countFor = name => (used.find(u => u.key === neighbourhoodKey(name)) || {}).count || 0;
  const listNames = Array.from(new Set(NEIGHBOURHOOD_FLAT.map(x => x.name))).sort((a, b) => a.localeCompare(b));
  const groups = Array.from(new Set(NEIGHBOURHOOD_GROUPS.map(g => g.group).concat([NB_ADDED_GROUP])));
  const datalist = `<datalist id="nb-list-names">${listNames.map(n => `<option value="${escapeAttr(n)}"></option>`).join('')}</datalist>`;
  let pending;
  if (nbSugState === 'error') {
    pending = `<div class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950 space-y-1">
        <div><strong>Could not load suggestions.</strong> ${escapeHtml(nbSugError)}</div>
        <div>Make sure <strong>supabase-neighbourhoods.sql</strong> has been run in Supabase.</div>
        <button type="button" onclick="loadNbSuggestions()" class="font-bold underline">Try again</button></div>`;
  } else if (!nbSuggestions.length) {
    pending = '<p class="text-xs text-audit-muted">No new names waiting. Names people type that aren\'t on the list show up here.</p>';
  } else {
    pending = nbSuggestions.map(r => {
      const n = countFor(r.name);
      const when = r.created_at ? formatReportDate(String(r.created_at).slice(0, 10)) : '';
      const who = r.suggested_by_name ? `@${r.suggested_by_name}` : 'Anonymous';
      const id = escapeAttr(r.id);
      return `<div class="rounded-xl border border-audit-line p-3 space-y-2">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <div class="text-sm font-bold text-audit-ink">${escapeHtml(r.name)}</div>
          <div class="text-[11px] text-audit-muted">${escapeHtml([who, when, `${n} ${n === 1 ? 'rating' : 'ratings'}`].filter(Boolean).join(' · '))}</div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div class="flex gap-1.5">
            <select id="nb-group-${id}" aria-label="Area group" class="flex-1 min-w-0 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-audit-ink">${groups.map(g => `<option value="${escapeAttr(g)}" ${g === NB_ADDED_GROUP ? 'selected' : ''}>${escapeHtml(g)}</option>`).join('')}</select>
            <button type="button" onclick="approveNbSuggestion('${id}')" class="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700">Approve</button>
          </div>
          <div class="flex gap-1.5">
            <input id="nb-into-${id}" list="nb-list-names" placeholder="Merge into…" aria-label="Merge into an existing name" class="flex-1 min-w-0 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-audit-ink">
            <button type="button" onclick="mergeNbSuggestion('${id}')" class="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200">Merge</button>
          </div>
          <div class="flex sm:justify-end"><button type="button" onclick="rejectNbSuggestion('${id}')" class="px-2.5 py-1.5 rounded-lg text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100">Reject</button></div>
        </div>
      </div>`;
    }).join('');
  }
  const reassign = `<div class="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
      <div class="text-xs font-extrabold text-audit-ink">Move ratings to another neighbourhood</div>
      <p class="text-[11px] text-audit-muted">Every road and junction rating filed under the first name moves to the second, e.g. a misspelling into the listed name.</p>
      <div class="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
        <select id="nb-move-from" aria-label="From neighbourhood" class="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-audit-ink">
          <option value="">From…</option>${used.map(u => `<option value="${escapeAttr(u.key)}">${escapeHtml(u.name)} (${u.count}${isListedNeighbourhood(u.name) ? '' : ', not on list'})</option>`).join('')}</select>
        <input id="nb-move-to" list="nb-list-names" placeholder="To…" aria-label="To neighbourhood" class="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-audit-ink">
        <button type="button" onclick="reassignNbFromTool()" class="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover">Move ratings</button>
      </div>
    </div>`;
  const fileRow = `<div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px] text-audit-muted">
      <span>Approved names are added to <code>neighbourhoods.json</code> on GitHub every night. Need it sooner? Download the updated file and upload it in place of the old one.</span>
      <button type="button" onclick="downloadUpdatedNeighbourhoods()" class="shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200">Download updated neighbourhoods.json</button>
    </div>`;
  return datalist + `<div class="space-y-2">${pending}</div>` + reassign + fileRow;
}

// The list file with every approved name added under its group (same rules as scripts/sync-neighbourhoods.mjs)
function mergeApprovedNeighbourhoods(data, approved) {
  const groups = data.groups;
  const known = new Set();
  groups.forEach(g => {
    (g.names || []).forEach(n => known.add(neighbourhoodKey(n)));
    (g.eastWest || []).forEach(n => { known.add(neighbourhoodKey(`${n} (East)`)); known.add(neighbourhoodKey(`${n} (West)`)); });
  });
  const added = [];
  approved.forEach(row => {
    const name = String(row.name || '').trim().replace(/\s+/g, ' ');
    const key = neighbourhoodKey(name);
    if (!key || known.has(key)) return;
    const groupName = String(row.group || '').trim() || NB_ADDED_GROUP;
    let g = groups.find(x => x.group === groupName);
    if (!g) { g = { group: groupName, names: [] }; groups.push(g); }
    if (!Array.isArray(g.names)) g.names = [];
    g.names.push(name);
    known.add(key);
    added.push(name);
  });
  return added;
}
async function downloadUpdatedNeighbourhoods() {
  if (!isAdminUser()) return;
  try {
    await loadNeighbourhoodExtras();
    const res = await fetch(NEIGHBOURHOOD_FILE, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const added = mergeApprovedNeighbourhoods(data, NEIGHBOURHOOD_EXTRAS.approved || []);
    if (!added.length) { showBanner('Every approved name is already in neighbourhoods.json.', 'success', 5000); return; }
    const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'neighbourhoods.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showBanner(`Added ${added.length} name${added.length === 1 ? '' : 's'} (${added.join(', ')}). Upload the file to GitHub in place of neighbourhoods.json.`, 'success', 9000);
  } catch (err) {
    showBanner(`Could not build the file: ${String(err?.message || err)}`, 'error', 7000);
  }
}

// Move road ratings from one neighbourhood name to another (admins). Returns { moved, failed }.
async function reassignNeighbourhoodRatings(fromKey, toName) {
  const target = canonicalNeighbourhood(toName);
  const saved = loadSavedSubmissions();
  const moved = [];
  const next = saved.map(item => {
    const sub = item.submission;
    if (!sub || neighbourhoodKey(sub.locality) !== fromKey || String(sub.locality || '').trim() === target) return item;
    const updated = normalizeSubmission({ ...sub, locality: target });
    moved.push(updated);
    return { ...item, submission: updated };
  });
  // junction ratings too
  const movedJn = [];
  junctionRatings = (junctionRatings || []).map(r => {
    if (neighbourhoodKey(r.locality) !== fromKey || String(r.locality || '').trim() === target) return r;
    const updated = { ...r, locality: target };
    movedJn.push(updated);
    return updated;
  });
  if (!moved.length && !movedJn.length) return { moved: 0, failed: 0 };
  let failed = 0;
  if (moved.length) {
    writeSavedSubmissions(next);
    allSegments = rebuildSegmentsFromSubmissions(next);
    persistSegmentsToStorage(allSegments);
    for (const sub of moved) {
      const seg = allSegments.find(sg => Number(sg.roadId) === Number(sub.roadId));
      const median = seg && hasRecordedScore(seg.overallMedian) ? Number(seg.overallMedian) : null;
      const res = await upsertSubmissionToSupabase(sub, median, true);
      if (!res.ok) failed += 1;
    }
  }
  if (movedJn.length) {
    writeJunctionCache();
    rebuildJunctions();
    for (const rec of movedJn) {
      const res = await saveJunctionToSupabase(rec, true);
      if (!res.ok) failed += 1;
    }
  }
  applyFiltersAndRender();
  if (currentView === 'saved') renderSavedRoadsView();
  return { moved: moved.length + movedJn.length, failed };
}
function nbMovedMessage(r, toName) {
  if (!r.moved) return 'No ratings needed moving.';
  return r.failed
    ? `Moved here, but ${r.failed} of ${r.moved} rating${r.moved === 1 ? '' : 's'} could not be saved to the database.`
    : `Moved ${r.moved} rating${r.moved === 1 ? '' : 's'} to "${canonicalNeighbourhood(toName)}".`;
}
function saveNbExtras() {
  try { localStorage.setItem(NB_EXTRAS_CACHE_KEY, JSON.stringify(NEIGHBOURHOOD_EXTRAS)); } catch (_) { /* storage blocked */ }
}
async function reviewNbSuggestion(id, patch) {
  const { error } = await supabaseClient.from('neighbourhood_suggestions')
    .update({ ...patch, reviewed_by: currentUserId(), reviewed_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
  nbSuggestions = nbSuggestions.filter(r => String(r.id) !== String(id));
}
async function approveNbSuggestion(id) {
  if (!isAdminUser()) return;
  const r = nbSuggestions.find(x => String(x.id) === String(id)); if (!r) return;
  const group = byId(`nb-group-${id}`)?.value || NB_ADDED_GROUP;
  if (!(await verifyAdminSession('approve neighbourhood names'))) return;
  try {
    await reviewNbSuggestion(id, { status: 'approved', area_group: group });
    NEIGHBOURHOOD_EXTRAS.approved.push({ name: r.name, group });
    saveNbExtras();
    applyNeighbourhoodExtras();
    refreshNbAdmin();
    showBanner(`"${r.name}" is now on the neighbourhood list (${group}).`, 'success', 5000);
  } catch (err) { showBanner(`Could not approve: ${describeSupabaseError(err)}`, 'error', 7000); }
}
async function mergeNbSuggestion(id) {
  if (!isAdminUser()) return;
  const r = nbSuggestions.find(x => String(x.id) === String(id)); if (!r) return;
  const into = String(byId(`nb-into-${id}`)?.value || '').trim();
  if (!into) { showBanner('Type or pick the name to merge into.', 'warn', 4000); byId(`nb-into-${id}`)?.focus(); return; }
  if (neighbourhoodKey(into) === neighbourhoodKey(r.name)) { showBanner('Pick a different name to merge into.', 'warn', 4000); return; }
  const target = canonicalNeighbourhood(into);
  const n = (nbNamesInUse().find(u => u.key === neighbourhoodKey(r.name)) || {}).count || 0;
  const ok = await requestUserConfirmation('Merge neighbourhood name?',
    `"${r.name}" will be treated as "${target}", and its ${n} rating${n === 1 ? '' : 's'} will move there.`,
    { confirmLabel: 'Merge', cancelLabel: 'Cancel', tone: 'neutral' });
  if (!ok || !(await verifyAdminSession('merge neighbourhood names'))) return;
  try {
    await reviewNbSuggestion(id, { status: 'merged', merged_into: target });
    NEIGHBOURHOOD_EXTRAS.merged.push({ name: r.name, into: target });
    saveNbExtras();
    const res = await reassignNeighbourhoodRatings(neighbourhoodKey(r.name), target);
    applyNeighbourhoodExtras();
    refreshNbAdmin();
    showBanner(nbMovedMessage(res, target), res.failed ? 'warn' : 'success', 6000);
  } catch (err) { showBanner(`Could not merge: ${describeSupabaseError(err)}`, 'error', 7000); }
}
async function rejectNbSuggestion(id) {
  if (!isAdminUser()) return;
  const r = nbSuggestions.find(x => String(x.id) === String(id)); if (!r) return;
  const ok = await requestUserConfirmation('Reject this name?',
    `"${r.name}" won't be added to the list. Ratings that use it keep the name; you can move them with "Move ratings to another neighbourhood".`,
    { confirmLabel: 'Reject', cancelLabel: 'Cancel', tone: 'danger' });
  if (!ok || !(await verifyAdminSession('reject neighbourhood names'))) return;
  try { await reviewNbSuggestion(id, { status: 'rejected' }); refreshNbAdmin(); showBanner(`Rejected "${r.name}".`, 'success', 4000); }
  catch (err) { showBanner(`Could not reject: ${describeSupabaseError(err)}`, 'error', 7000); }
}
async function reassignNbFromTool() {
  if (!isAdminUser()) return;
  const fromKey = byId('nb-move-from')?.value || '';
  const to = String(byId('nb-move-to')?.value || '').trim();
  const from = nbNamesInUse().find(u => u.key === fromKey);
  if (!from) { showBanner('Choose the neighbourhood to move ratings from.', 'warn', 4000); return; }
  if (!to) { showBanner('Type or pick the neighbourhood to move them to.', 'warn', 4000); byId('nb-move-to')?.focus(); return; }
  const target = canonicalNeighbourhood(to);
  if (target === from.name) { showBanner('Pick a different neighbourhood.', 'warn', 4000); return; }
  const ok = await requestUserConfirmation('Move ratings?',
    `Move ${from.count} rating${from.count === 1 ? '' : 's'} from "${from.name}" to "${target}"?${isListedNeighbourhood(to) ? '' : ' That name is not on the neighbourhood list.'} Scores stay the same.`,
    { confirmLabel: 'Move', cancelLabel: 'Cancel', tone: 'neutral' });
  if (!ok || !(await verifyAdminSession('move ratings between neighbourhoods'))) return;
  const res = await reassignNeighbourhoodRatings(fromKey, target);
  refreshNbAdmin();
  showBanner(nbMovedMessage(res, target), res.failed ? 'warn' : 'success', 6000);
}

// ---------- Admin panel ----------
async function loadAdminUsers() {
  if (!isAdminUser() || !isSupabaseReady()) return;
  adminUsersState = 'loading';
  refreshAdminPanel();
  try {
    const { data, error } = await supabaseClient.rpc('admin_list_users');
    if (error) throw error;
    adminUsersCache = Array.isArray(data) ? data : [];
    adminUsersState = 'ok';
  } catch (err) {
    adminUsersState = 'error';
    adminUsersError = String(err?.message || err || 'Unknown error');
  }
  refreshAdminPanel();
  if (isManageOpen()) renderManagePanel();
}

function refreshAdminPanel() {
  const slot = byId('admin-panel-slot');
  if (slot) slot.innerHTML = buildAdminPanelHtml();
  if (slot && adminTab === 'manage') renderManagePanel();
}
// The Manage ratings table now lives in Admin tools
function isManageOpen() { return currentView === 'admin' && adminTab === 'manage'; }

function setAdminUserQuery(value) {
  adminUserQuery = String(value || '');
  const list = byId('admin-user-list');
  if (list) list.innerHTML = buildAdminUserRowsHtml();
}

async function changeUserRole(userId, newRole) {
  if (!isAdminUser()) return;
  const user = adminUsersCache.find(u => String(u.id) === String(userId));
  const label = user ? (user.username ? `@${user.username}` : (user.display_name || user.email || 'this user')) : 'this user';
  const granting = newRole !== 'contributor';
  const copy = {
    admin: ['Grant admin access?', `${label} will be able to edit and delete any submission and change other users' roles.`, 'Make admin'],
    moderator: ['Make moderator?', `${label} will be able to edit any rating and handle flags, but not delete ratings, merge roads or change roles. Their flags get priority.`, 'Make moderator'],
    contributor: ['Remove access?', `${label} will go back to being a contributor and lose ${user?.role === 'moderator' ? 'moderator' : 'admin'} tools.`, 'Make contributor']
  }[newRole] || ['Change role?', '', 'Change'];
  const ok = await requestUserConfirmation(copy[0], copy[1], { confirmLabel: copy[2], cancelLabel: 'Cancel', tone: granting ? 'neutral' : 'danger' });
  if (!ok) return;
  try {
    const { error } = await supabaseClient.rpc('admin_set_user_role', { target_user: userId, new_role: newRole });
    if (error) throw error;
    if (user) user.role = newRole;
    refreshAdminPanel();
    showBanner(`${label} is now ${newRole === 'admin' ? 'an admin' : newRole === 'moderator' ? 'a moderator' : 'a contributor'}.`, 'success', 4000);
  } catch (err) {
    showBanner(`Could not change the role: ${err?.message || err}`, 'warn', 6000);
  }
}

function buildAdminUserRowsHtml() {
  const q = adminUserQuery.trim().toLowerCase();
  const countsByUser = new Map();
  loadSavedSubmissions().forEach(item => {
    const uid = item.submission?.userId;
    if (uid) countsByUser.set(uid, (countsByUser.get(uid) || 0) + 1);
  });
  const rows = adminUsersCache
    .filter(u => !q || `${u.username || ''} @${u.username || ''} ${u.display_name || ''} ${u.email || ''} ${u.role || ''}`.toLowerCase().includes(q))
 .sort((a, b) => ({ admin: 0, moderator: 1 }[a.role] ?? 2) - ({ admin: 0, moderator: 1 }[b.role] ?? 2) || (countsByUser.get(b.id) || 0) - (countsByUser.get(a.id) || 0));
  if (rows.length === 0) {
    return `<div class="py-4 text-center text-xs text-audit-muted">${adminUsersCache.length ? 'No users match.' : 'No users yet.'}</div>`;
  }
  return rows.map(u => {
    const isSelf = String(u.id) === currentUserId();
    const isAdm = u.role === 'admin';
    const reviews = countsByUser.get(u.id) || 0;
    return `
      <div class="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs font-extrabold text-audit-ink truncate">${u.username ? '@' + escapeHtml(u.username) : escapeHtml(u.display_name || (u.email || '').split('@')[0] || 'User')}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${isAdm ? 'bg-audit-ink text-audit-accent' : u.role === 'moderator' ? 'bg-violet-700 text-white' : 'bg-gray-100 text-audit-slate'}">${roleLabel(u.role)}</span>
            ${isSelf ? '<span class="text-[10px] font-bold text-audit-muted">(you)</span>' : ''}
          </div>
          <div class="text-[11px] text-audit-muted tabular-nums truncate">${escapeHtml(u.email || '')} · ${reviews} audit${reviews === 1 ? '' : 's'}${u.created_at ? ` · joined ${escapeHtml(formatReportDate(String(u.created_at).slice(0, 10)))}` : ''}</div>
        </div>
        <div class="shrink-0 flex flex-wrap gap-1.5">
          ${isSelf
            ? '<span class="text-[11px] text-audit-muted">Another admin can change your role</span>'
            : [
              u.role !== 'moderator' ? `<button type="button" onclick="changeUserRole('${escapeAttr(u.id)}', 'moderator')" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-violet-50 text-violet-800 border border-violet-200 hover:bg-violet-100 transition">Make moderator</button>` : '',
              !isAdm ? `<button type="button" onclick="changeUserRole('${escapeAttr(u.id)}', 'admin')" class="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-audit-ink text-audit-accent hover:bg-gray-800 transition">Make admin</button>` : '',
              u.role === 'admin' || u.role === 'moderator' ? `<button type="button" onclick="changeUserRole('${escapeAttr(u.id)}', 'contributor')" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition">Remove ${u.role === 'admin' ? 'admin' : 'moderator'}</button>` : ''
            ].join('')}
        </div>
      </div>`;
  }).join('');
}

function buildAdminPanelHtml() {
  if (!isAdminUser()) return buildModeratorPanelHtml();
  const all = loadSavedSubmissions();
  const withAccount = all.filter(item => item.submission?.userId).length;
  const contributors = new Set(all.map(item => item.submission?.userId).filter(Boolean)).size;
  let usersBody = '';
  if (adminUsersState === 'loading' || adminUsersState === 'idle') {
    usersBody = '<div class="py-4 flex items-center justify-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Loading users…</div>';
  } else if (adminUsersState === 'error') {
    usersBody = `<div class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950 space-y-1">
        <div><strong>Could not load users.</strong> ${escapeHtml(adminUsersError)}</div>
        <div>Make sure <strong>supabase-setup.sql</strong> has been run (it creates the <code>admin_list_users</code> and <code>admin_set_user_role</code> functions).</div>
        <button type="button" onclick="loadAdminUsers()" class="font-bold underline">Try again</button>
      </div>`;
  } else {
    usersBody = `
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <input type="search" placeholder="Search users by username, email or role…" value="${escapeAttr(adminUserQuery)}" oninput="setAdminUserQuery(this.value)"
          class="w-full sm:w-72 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent" />
        <button type="button" onclick="loadAdminUsers()" class="self-start sm:self-auto px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Refresh</button>
      </div>
      <div id="admin-user-list" class="divide-y divide-gray-100">${buildAdminUserRowsHtml()}</div>`;
  }

  const tab = ADMIN_TABS.some(t => t.id === adminTab) ? adminTab : 'overview';
  const counts = { flags: adminFlagsState === 'ok' ? adminFlags.length : 0, nb: nbSugState === 'ok' ? nbSuggestions.length : 0, feed: feedAdmin.state === 'ok' ? new Set(feedAdmin.reports.map(r => r.post_id)).size : 0, manage: manageProblemCount(), overlaps: overlapPairCount() };
  const sections = {
    overview: `
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h3 class="text-sm sm:text-base font-bold text-audit-ink">Manage submissions and people</h3>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" onclick="setAdminTab('manage')" class="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Find &amp; edit submissions</button>
          <button type="button" onclick="setAdminTab('manage')" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Advanced search</button>
          <button type="button" onclick="exportSavedCsv()" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Export CSV</button>
        </div>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div class="rounded-xl border border-audit-line bg-gray-50/70 p-3"><div class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">All audits</div><div class="text-xl font-extrabold text-audit-ink tabular-nums">${all.length}</div></div>
        <div class="rounded-xl border border-audit-line bg-gray-50/70 p-3"><div class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">With an account</div><div class="text-xl font-extrabold text-audit-ink tabular-nums">${withAccount}</div></div>
        <div class="rounded-xl border border-audit-line bg-gray-50/70 p-3"><div class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">Without account</div><div class="text-xl font-extrabold text-audit-ink tabular-nums">${all.length - withAccount}</div></div>
        <div class="rounded-xl border border-audit-line bg-gray-50/70 p-3"><div class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">Active contributors</div><div class="text-xl font-extrabold text-audit-ink tabular-nums">${contributors}</div></div>
      </div>

      <ul class="text-[11px] text-audit-slate space-y-1">
        <li>• In <strong>Manage ratings</strong> you can edit, delete and act on many ratings at once. In <strong>Leaderboard › All ratings</strong> you also get Edit and Delete on every entry, plus <strong>Jump to Review</strong> (type an ID and press Enter).</li>
        <li>• On the <strong>map</strong>, the road inspector shows a Delete button for whole roads.</li>
        <li>• These rights are enforced by the database, not just this page.</li>
      </ul>`,
    manage: `<div id="manage-panel" class="space-y-3"></div>`,
    flags: `      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="text-xs font-extrabold text-audit-ink">Flagged audits${adminFlagsState === 'ok' && adminFlags.length ? ` <span class="ml-1 px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] tabular-nums">${adminFlags.length}</span>` : ''}</div>
          <button type="button" onclick="loadAdminFlags()" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Refresh</button>
        </div>
        <div id="admin-flags-slot" class="space-y-2 scroll-mt-24">${buildAdminFlagsHtml()}</div>
      </div>

`,
    overlaps: `      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="text-xs font-extrabold text-audit-ink inline-flex items-center">Overlapping roads${hintIcon('Pairs of rated roads whose lines run along each other on the map. Merge moves one road\'s ratings onto the other; Keep both marks them as different stretches so they are not listed again.')}</div>
        </div>
        <div id="admin-overlaps-slot" class="space-y-2">${buildAdminOverlapsHtml()}</div>
      </div>

`,
    nb: `      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="text-xs font-extrabold text-audit-ink inline-flex items-center gap-1">Neighbourhood names <span id="admin-nb-count" class="${nbSugState === 'ok' && nbSuggestions.length ? '' : 'hidden'} ml-1 px-1.5 py-0.5 rounded-md bg-amber-500 text-white text-[10px] tabular-nums">${nbSugState === 'ok' && nbSuggestions.length ? nbSuggestions.length : ''}</span>${hintIcon('New names people typed while rating. Approve adds a name to the list; Merge treats it as an existing name and moves its ratings; Reject leaves it off the list.')}</div>
          <button type="button" onclick="loadNbSuggestions()" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Refresh</button>
        </div>
        <div id="admin-nb-slot" class="space-y-2">${buildAdminNbHtml()}</div>
      </div>

`,
    feed: `${feedAdminHtml()}`,
    sponsors: `${sponsorsAdminHtml()}`,
    people: `      <div class="space-y-2">
        <div class="text-xs font-extrabold text-audit-ink">Users &amp; roles</div>
        ${usersBody}
      </div>
`
  };
  return `
    <div class="space-y-4">
      ${adminTabsHtml(ADMIN_TABS, tab, counts)}
      ${sections[tab]}
    </div>`;
}
// Moderators: edit tools and the flag queue (no deleting, merging or roles)
function buildModeratorPanelHtml() {
  const tab = MOD_TABS.some(t => t.id === adminTab) ? adminTab : 'overview';
  const counts = { flags: adminFlagsState === 'ok' ? adminFlags.length : 0, feed: feedAdmin.state === 'ok' ? new Set(feedAdmin.reports.map(r => r.post_id)).size : 0, manage: manageProblemCount() };
  const sections = {
    overview: `
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h3 class="text-sm sm:text-base font-bold text-audit-ink">Fix ratings and work through flags</h3>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" onclick="setAdminTab('manage')" class="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Find &amp; edit submissions</button>
          <button type="button" onclick="exportSavedCsv()" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Export CSV</button>
        </div>
      </div>
      <ul class="text-[11px] text-audit-slate space-y-1">
        <li>• You can <strong>edit</strong> any street or junction rating, including redrawing its route, from <strong>Manage ratings</strong> or <strong>Leaderboard › All ratings</strong>.</li>
        <li>• You can mark flags as fixed or dismiss them. Flags you raise go to the top of the queue for admins.</li>
        <li>• Deleting ratings, merging roads and changing roles stay with admins.</li>
      </ul>`,
    manage: `<div id="manage-panel" class="space-y-3"></div>`,
    flags: `      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="text-xs font-extrabold text-audit-ink">Flagged audits${adminFlagsState === 'ok' && adminFlags.length ? ` <span class="ml-1 px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] tabular-nums">${adminFlags.length}</span>` : ''}</div>
          <button type="button" onclick="loadAdminFlags()" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Refresh</button>
        </div>
        <div id="admin-flags-slot" class="space-y-2 scroll-mt-24">${buildAdminFlagsHtml()}</div>
      </div>
`
,
    feed: `${feedAdminHtml()}`
  };
  return `
    <div class="space-y-4">
      ${adminTabsHtml(MOD_TABS, tab, counts)}
      ${sections[tab]}
    </div>`;
}

// =======================================================================
// 11b. PUBLIC LEADERBOARD
// =======================================================================
let leaderboardNames = null;        // Map userId -> username (people who appear publicly)
let leaderboardState = 'idle';      // idle | loading | ok | fallback
let leaderboardSort = 'roads';      // roads | km | audits
let leaderboardExpanded = false;
let leaderboardPeriod = 'all';     // all | month
const LEADERBOARD_TOP = 10, LEADERBOARD_MAX = 50;

async function loadLeaderboardNames(force = false) {
  if (!force && (leaderboardState === 'loading' || leaderboardState === 'ok')) return;
  if (!isSupabaseReady()) { leaderboardState = 'fallback'; refreshLeaderboardCard(); return; }
  leaderboardState = 'loading';
  try {
    const { data, error } = await withTimeout(supabaseClient.rpc('public_leaderboard_names'), 15000, 'Leaderboard');
    if (error) throw error;
    leaderboardNames = new Map((Array.isArray(data) ? data : []).filter(r => r && r.id && r.username).map(r => [String(r.id), String(r.username)]));
    leaderboardState = 'ok';
  } catch (err) {
    // Database not updated yet: fall back to the reviewer names people typed on their audits
    console.warn('Leaderboard names unavailable:', err?.message || err);
    leaderboardNames = null;
    leaderboardState = 'fallback';
  }
  refreshLeaderboardCard();
}

// One row per account that has submitted: roads, distinct km, audits
function computeLeaderboardRows(since = null) {
  const inPeriod = x => !since || String(x.createdAt || x.auditDate || '') >= since;
  const all = loadSavedSubmissions().map(item => item.submission).filter(Boolean).filter(inPeriod);
  const segLen = new Map((allSegments || []).map(s => [String(s.roadId), Number(s.lengthMeters)]));
  const byUser = new Map();
  all.forEach(sub => {
    if (!sub.userId) return;
    const uid = String(sub.userId);
    if (!byUser.has(uid)) byUser.set(uid, { uid, audits: 0, roads: new Map(), lastName: '', lastAt: '' });
    const row = byUser.get(uid);
    row.audits += 1;
    const rid = String(sub.roadId);
    if (rid && rid !== 'null' && rid !== 'undefined' && !row.roads.has(rid)) {
      const known = segLen.get(rid);
      row.roads.set(rid, Number.isFinite(known) && known > 0
        ? known
        : (computePathLengthMeters(normalizePathCoords(sub.pathCoords, sub.startCoord, sub.stopCoord)) || 0));
    }
    const at = String(sub.createdAt || sub.auditDate || '');
    if (at >= row.lastAt) { row.lastAt = at; row.lastName = String(sub.reviewerName || '').trim(); }
  });
  // Junction ratings: count as audits, plus the number of different junctions
  (typeof junctionRatings !== 'undefined' ? junctionRatings : []).filter(inPeriod).forEach(jr => {
    if (!jr.userId) return;
    const uid = String(jr.userId);
    if (!byUser.has(uid)) byUser.set(uid, { uid, audits: 0, roads: new Map(), lastName: '', lastAt: '' });
    const row = byUser.get(uid);
    row.audits += 1;
    row.junctions = row.junctions || new Set();
    row.junctions.add(String(jr.junctionId));
    const at = String(jr.createdAt || jr.auditDate || '');
    if (at >= row.lastAt) { row.lastAt = at; row.lastName = String(jr.reviewerName || '').trim(); }
  });
  return Array.from(byUser.values()).map(r => ({
    uid: r.uid,
    audits: r.audits,
    roads: r.roads.size,
    meters: Array.from(r.roads.values()).reduce((a, b) => a + b, 0),
    fallbackName: r.lastName,
    junctions: r.junctions ? r.junctions.size : 0
  }));
}

function sortLeaderboardRows(rows, key = leaderboardSort) {
  const val = r => key === 'km' ? r.meters : (key === 'audits' ? r.audits : (key === 'junctions' ? r.junctions : r.roads));
  const sorted = rows.slice().sort((a, b) =>
    val(b) - val(a) || b.roads - a.roads || b.meters - a.meters || b.audits - a.audits || a.uid.localeCompare(b.uid));
  // Only a full tie (same main figure, roads, km and audits) shares a rank: 1, 2, 2, 4
  let prev = null, rank = 0;
  sorted.forEach((r, i) => {
    const v = [val(r), r.roads, Math.round(r.meters / 10), r.audits].join('|');
    if (v !== prev) { rank = i + 1; prev = v; }
    r.rank = rank;
  });
  return sorted;
}

// Rank used on the account dashboard and certificate (roads, then km, then audits)
function leaderboardRankFor(uid) {
  const ranked = sortLeaderboardRows(computeLeaderboardRows(), 'roads');
  const me = ranked.find(r => r.uid === String(uid));
  return { rank: me ? me.rank : null, contributors: ranked.length };
}

function leaderboardPeriodStart() {
  if (leaderboardPeriod !== 'month') return null;
  const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
}
function leaderboardVisibleRows() {
  const ranked = sortLeaderboardRows(computeLeaderboardRows(leaderboardPeriodStart()));
  if (leaderboardState === 'ok' && leaderboardNames) {
    return ranked.filter(r => leaderboardNames.has(r.uid)).map(r => ({ ...r, name: '@' + leaderboardNames.get(r.uid) }));
  }
  return ranked.map(r => ({ ...r, name: r.fallbackName || 'Contributor' }));
}

function setLeaderboardSort(key) {
  leaderboardSort = ['roads', 'km', 'audits', 'junctions'].includes(key) ? key : 'roads';
  refreshLeaderboardCard();
}

function toggleLeaderboardExpanded() {
  leaderboardExpanded = !leaderboardExpanded;
  refreshLeaderboardCard();
}

function openLeaderboard() {
  switchView('leaderboard');
}

// The leaderboard has its own page (trophy button, top right)
function renderLeaderboardView() {
  const box = byId('leaderboard-container');
  if (!box) return;
  // the profile only for people shown on the leaderboard
  if (contributorUid && !leaderboardVisibleRows().some(r => r.uid === contributorUid)) contributorUid = null;
  box.innerHTML = `
    <div id="lb-sponsor-slot">${lbSponsorHtml()}</div>
    <div id="lb-stats-slot">${lbStatsHtml()}</div>
    <div id="lb-me-slot">${lbMeHtml()}</div>
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start lg:grid-flow-dense">
      <div class="lg:col-span-5">${buildLeaderboardCardHtml()}</div>
      <div class="lg:col-span-7 lg:row-span-3 space-y-5">
        <div id="contributor-panel" class="scroll-mt-20">${contributorUid ? contributorPanelHtml() : ''}</div>
        <div id="feed-slot">${feedHtml()}</div>
      </div>
      <div id="lb-champs-slot" class="lg:col-span-5">${lbChampionsHtml()}</div>
      <div id="lb-needs-slot" class="lg:col-span-5">${lbNeedsHtml()}</div>
    </div>`;
  drawContributorMap();
  if (feedState === 'idle') loadFeed();
  if (sponsorState === 'idle') loadSponsors(); else startSponsorRotation();
}

// ---------- Contributor profile: what one person has rated, on a map (like Mapillary) ----------
let contributorUid = null;
let contributorMap = null;

function openContributor(uid) {
  contributorUid = contributorUid === String(uid) ? null : String(uid);
  if (currentView !== 'leaderboard') { switchView('leaderboard'); return; }
  renderLeaderboardView();
  if (contributorUid) byId('contributor-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closeContributor() {
  contributorUid = null;
  renderLeaderboardView();
}

// Everything one person has rated: roads (grouped) and junctions (grouped)
function contributorData(uid) {
  const subs = loadSavedSubmissions().map(i => i.submission).filter(s => s && String(s.userId) === String(uid));
  const roads = new Map();
  subs.forEach(s => {
    const key = String(s.roadId);
    if (!roads.has(key)) roads.set(key, { roadId: s.roadId, name: s.roadName || 'Unnamed road', locality: s.locality || '', ratings: [] });
    roads.get(key).ratings.push(s);
  });
  const jrs = (typeof junctionRatings !== 'undefined' ? junctionRatings : []).filter(r => String(r.userId) === String(uid));
  const junctions = new Map();
  jrs.forEach(r => {
    const key = String(r.junctionId);
    if (!junctions.has(key)) junctions.set(key, { junctionId: r.junctionId, name: r.junctionName || 'Junction', point: r.point, ratings: [] });
    junctions.get(key).ratings.push(r);
  });
  const dates = subs.map(s => s.auditDate).concat(jrs.map(r => r.auditDate)).filter(Boolean).sort();
  const lastOf = list => list.map(x => x.auditDate || '').sort().pop() || '';
  const roadList = Array.from(roads.values()).map(r => ({
    ...r, score: computeMedian(r.ratings.map(computeSubmissionWeightedScore).filter(hasRecordedScore)), last: lastOf(r.ratings)
  })).sort((a, b) => b.last.localeCompare(a.last));
  const junctionList = Array.from(junctions.values()).map(x => ({
    ...x, score: computeMedian(x.ratings.map(computeJunctionScore).filter(hasRecordedScore)), last: lastOf(x.ratings)
  })).sort((a, b) => b.last.localeCompare(a.last));
  return {
    subs, jrs, roadList, junctionList,
    first: dates[0] || '', last: dates[dates.length - 1] || '',
    neighbourhoods: new Set(subs.map(s => s.locality).filter(Boolean)).size
  };
}

function contributorPanelHtml() {
  if (!contributorUid) {
    return `<div class="hidden lg:flex bg-white rounded-2xl border border-dashed border-gray-300 p-8 flex-col items-center justify-center text-center gap-2 min-h-[320px]">
        <svg class="w-8 h-8 text-audit-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"></path><path d="M9 4v14M15 6v14"></path></svg>
        <div class="text-sm font-bold text-audit-ink">Pick someone on the leaderboard</div>
        <p class="text-xs text-audit-muted max-w-xs">You'll see every road and junction they've rated, on a map.</p>
      </div>`;
  }
  const row = leaderboardVisibleRows().find(r => r.uid === contributorUid) || {};
  const d = contributorData(contributorUid);
  const stat = (v, l) => `<div class="rounded-xl bg-gray-50 border border-gray-100 px-3 py-2"><div class="text-lg font-extrabold tabular-nums text-audit-ink leading-tight">${v}</div><div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">${l}</div></div>`;
  const placeRow = (icon, name, sub, score, onclick) => `
      <button type="button" onclick="${onclick}" class="w-full flex items-center gap-2.5 px-2 py-2 rounded-lg hover:bg-gray-50 text-left transition">
        ${icon}
        <span class="min-w-0 flex-1"><span class="block text-xs font-bold text-audit-ink truncate">${escapeHtml(name)}</span><span class="block text-[10px] text-audit-muted truncate">${escapeHtml(sub)}</span></span>
        <span class="text-xs font-extrabold tabular-nums shrink-0" style="color:${scoreToColorHex(score)}">${hasRecordedScore(score) ? score.toFixed(1) : '—'}</span>
      </button>`;
  const roadRows = d.roadList.map(r => placeRow(
    `<span class="w-4 h-1.5 rounded-full shrink-0" style="background:${scoreToColorHex(r.score)}"></span>`,
    r.name, [r.locality, `${r.ratings.length} rating${r.ratings.length === 1 ? '' : 's'}`, r.last ? formatReportDate(r.last) : ''].filter(Boolean).join(' · '),
    r.score, `showContributorRoad(${Number(r.roadId)})`)).join('');
  const jnRows = d.junctionList.map(x => placeRow(
    junctionIconHtml(scoreToColorHex(x.score), false).replace('jn-icon', 'jn-icon jn-legend'),
    x.name, [`${x.ratings.length} rating${x.ratings.length === 1 ? '' : 's'}`, x.last ? formatReportDate(x.last) : ''].filter(Boolean).join(' · '),
    x.score, `focusJunctionOnMap(${Number(x.junctionId)})`)).join('');
  return `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">${row.rank ? `#${row.rank} on the leaderboard` : 'Contributor'}</div>
          <h3 class="text-lg font-extrabold text-audit-ink truncate">${escapeHtml(row.name || 'Contributor')}</h3>
          <p class="text-[11px] text-audit-muted">${d.first ? `Rating since ${escapeHtml(formatReportDate(d.first))}` : ''}${d.last && d.last !== d.first ? ` · last on ${escapeHtml(formatReportDate(d.last))}` : ''}</p>
        </div>
        <button type="button" onclick="closeContributor()" class="w-8 h-8 rounded-full hover:bg-gray-100 flex items-center justify-center text-audit-muted shrink-0" aria-label="Close">✕</button>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
        ${stat(row.roads ?? d.roadList.length, 'Roads')}
        ${stat(formatKm(row.meters || 0), 'Distance')}
        ${stat(d.junctionList.length, 'Junctions')}
        ${stat(d.neighbourhoods, 'Areas')}
      </div>
      <div id="contributor-map" class="w-full h-64 sm:h-80 rounded-xl border border-audit-line overflow-hidden bg-gray-100" role="img" aria-label="Map of the roads and junctions ${escapeAttr(row.name || 'this person')} has rated"></div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted mb-1">Roads (${d.roadList.length})</div>
          <div class="max-h-72 overflow-y-auto -mx-1">${roadRows || '<p class="text-xs text-audit-muted px-1">No roads yet.</p>'}</div>
        </div>
        <div>
          <div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted mb-1">Junctions (${d.junctionList.length})</div>
          <div class="max-h-72 overflow-y-auto -mx-1">${jnRows || '<p class="text-xs text-audit-muted px-1">No junctions yet.</p>'}</div>
        </div>
      </div>
      <p class="text-[11px] text-audit-muted">Colours show this person's own scores. Tap a place to see it on the main map with everyone's ratings.</p>
    </div>`;
}

function drawContributorMap() {
  if (contributorMap) { try { contributorMap.remove(); } catch (_) {} contributorMap = null; }
  const el = byId('contributor-map');
  if (!el || !window.L || !contributorUid) return;
  const d = contributorData(contributorUid);
  try {
    contributorMap = window.L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false });
    window.L.tileLayer(TILE_CONFIGS.street.url, baseTileOptions(TILE_CONFIGS.street)).addTo(contributorMap);
    const bounds = [];
    d.roadList.forEach(r => r.ratings.forEach(s => {
      const pts = normalizePathCoords(s.pathCoords, s.startCoord, s.stopCoord);
      if (pts.length < 2) return;
      const ll = pts.map(p => [p.lat, p.lng]);
      const sc = computeSubmissionWeightedScore(s);
      window.L.polyline(ll, { color: '#FFFFFF', weight: 9, opacity: 0.9, lineCap: 'round', interactive: false }).addTo(contributorMap);
      window.L.polyline(ll, { color: scoreToColorHex(sc), weight: 5, lineCap: 'round' })
        .bindTooltip(`${escapeHtml(r.name)} · ${hasRecordedScore(sc) ? sc.toFixed(1) : '—'}`, { sticky: true })
        .on('click', () => showContributorRoad(Number(r.roadId)))
        .addTo(contributorMap);
      bounds.push(...ll);
    }));
    d.junctionList.forEach(x => {
      if (!x.point) return;
      window.L.marker([x.point.lat, x.point.lng], {
        icon: window.L.divIcon({ className: 'jn-icon-wrap', html: junctionIconHtml(scoreToColorHex(x.score), false), iconSize: [27, 27], iconAnchor: [13.5, 13.5] })
      }).bindTooltip(`${escapeHtml(x.name)} · ${hasRecordedScore(x.score) ? x.score.toFixed(1) : '—'}`)
        .on('click', () => focusJunctionOnMap(Number(x.junctionId)))
        .addTo(contributorMap);
      bounds.push([x.point.lat, x.point.lng]);
    });
    if (bounds.length) contributorMap.fitBounds(window.L.latLngBounds(bounds), { padding: [24, 24], maxZoom: 16 });
    else contributorMap.setView([19.076, 72.8777], 11);
  } catch (_) {}
}

// Open one of their roads on the main map (with everyone's ratings)
function showContributorRoad(roadId) {
  const seg = (allSegments || []).find(s => Number(s.roadId) === Number(roadId));
  if (!seg) return;
  switchAppMode('dashboard');
  setTimeout(() => {
    openInspectorForSegment(seg.id);
    try {
      const pts = segmentLines(seg).flat().map(p => [p.lat, p.lng]);
      if (leafletMap && pts.length) leafletMap.fitBounds(window.L.latLngBounds(pts), { padding: [40, 40], maxZoom: 17 });
    } catch (_) {}
  }, 150);
}

function refreshLeaderboardCard() {
  const el = byId('leaderboard-card');
  if (el) el.outerHTML = buildLeaderboardCardHtml();
  const set = (id, html) => { const x = byId(id); if (x) x.innerHTML = html; };
  set('lb-me-slot', lbMeHtml()); set('lb-champs-slot', lbChampionsHtml());
  if (byId('feed-slot')) refreshFeed(); // names arrive after the page first draws
}
function renderLbTabs() {
  const onRatings = currentView === 'saved';
  const btn = (label, active, on) => `<button type="button" role="tab" aria-selected="${active}" onclick="${on}" class="px-4 py-2 rounded-xl text-sm font-extrabold transition ${active ? 'bg-audit-ink text-audit-accent' : 'text-audit-ink hover:bg-gray-100'}">${label}</button>`;
  const html = `<div role="tablist" aria-label="Leaderboard" class="inline-flex gap-1 p-1 rounded-2xl bg-white border border-audit-line shadow-xs">
      ${btn('Rankings and feed', !onRatings, "guardLeaveAuditForm(() => switchView('leaderboard'), Boolean(currentSession?.isEditingSavedEntry))")}
      ${btn('All ratings', onRatings, 'guardLeaveAuditForm(() => openSavedTabFromHeader())')}
    </div>`;
  document.querySelectorAll('.lb-tabs-slot').forEach(el => { el.innerHTML = html; });
}
function setLeaderboardPeriod(p) { leaderboardPeriod = p === 'month' ? 'month' : 'all'; refreshLeaderboardCard(); }

function buildLeaderboardCardHtml() {
  if (leaderboardState === 'idle') setTimeout(() => loadLeaderboardNames(), 0);
  const me = currentUserId();
  const all = loadSavedSubmissions();
  const anonCount = all.filter(item => !item.submission?.userId).length
    + (typeof junctionRatings !== 'undefined' ? junctionRatings : []).filter(r => !r.userId).length;
  const rowsAll = leaderboardVisibleRows();
  // Ties make ranks repeat, so cut by position, not by rank
  const limit = leaderboardExpanded ? LEADERBOARD_MAX : LEADERBOARD_TOP;
  const rows = rowsAll.slice(0, limit);
  const myRow = me ? rowsAll.find(r => r.uid === me) : null;
  const meOutside = myRow && !rows.includes(myRow);
  const iAmHidden = me && leaderboardState === 'ok' && leaderboardNames && !leaderboardNames.has(me)
    && computeLeaderboardRows().some(r => r.uid === me);

  const metric = r => leaderboardSort === 'km'
    ? formatKm(r.meters)
    : (leaderboardSort === 'audits' ? `${r.audits}` : (leaderboardSort === 'junctions' ? `${r.junctions}` : `${r.roads}`));
  const metricLabel = leaderboardSort === 'km' ? 'distinct km' : (leaderboardSort === 'audits' ? 'audits' : (leaderboardSort === 'junctions' ? 'junctions' : 'roads'));
  const sub = r => {
    const bits = [];
    if (leaderboardSort !== 'roads') bits.push(`${r.roads} road${r.roads === 1 ? '' : 's'}`);
    if (leaderboardSort !== 'km') bits.push(formatKm(r.meters));
    if (leaderboardSort !== 'audits') bits.push(`${r.audits} audit${r.audits === 1 ? '' : 's'}`);
    if (leaderboardSort !== 'junctions' && r.junctions) bits.push(`${r.junctions} junction${r.junctions === 1 ? '' : 's'}`);
    return bits.join(' · ');
  };
  const rankBadge = rank => rank <= 3
    ? `<span class="w-8 h-8 shrink-0 rounded-full ${rank === 1 ? 'bg-audit-accent text-audit-ink' : 'bg-audit-ink text-audit-accent'} text-xs font-extrabold flex items-center justify-center tabular-nums">${rank}</span>`
    : `<span class="w-8 h-8 shrink-0 rounded-full bg-gray-100 text-audit-slate text-xs font-extrabold flex items-center justify-center tabular-nums">${rank}</span>`;
  const rowHtml = r => {
    const mine = r.uid === me;
    const open = r.uid === contributorUid;
    return `
      <li role="button" tabindex="0" onclick="openContributor('${escapeAttr(r.uid)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openContributor('${escapeAttr(r.uid)}')}"
        aria-label="See what ${escapeAttr(r.name)} has rated" title="See what ${escapeAttr(r.name)} has rated on a map"
        class="flex items-center gap-3 py-2.5 cursor-pointer transition -mx-2 px-2 rounded-xl ${open ? 'bg-audit-ink/5 ring-2 ring-audit-ink' : mine ? 'bg-audit-accent/15 hover:bg-audit-accent/25' : 'hover:bg-gray-50'}">
        ${rankBadge(r.rank)}
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-sm font-extrabold text-audit-ink truncate">${escapeHtml(r.name)}</span>
            ${mine ? '<span class="shrink-0 px-1.5 py-0.5 rounded-md bg-audit-ink text-audit-accent text-[10px] font-extrabold uppercase tracking-wider">You</span>' : ''}
          </div>
          <div class="text-[11px] text-audit-muted tabular-nums truncate">${escapeHtml(sub(r))}</div>
        </div>
        <div class="text-right shrink-0">
          <div class="text-base sm:text-lg font-extrabold text-audit-ink tabular-nums leading-tight">${escapeHtml(metric(r))}</div>
        </div>
      </li>`;
  };
  const sortBtn = (key, label) => `<button type="button" onclick="setLeaderboardSort('${key}')" aria-pressed="${leaderboardSort === key}"
      class="px-2.5 py-1 rounded-full text-[11px] font-extrabold transition ${leaderboardSort === key ? 'bg-audit-ink text-white' : 'text-audit-slate hover:bg-gray-100'}">${label}</button>`;

  let body;
  if (isInitialDataLoading || leaderboardState === 'loading' && rowsAll.length === 0) {
    body = '<div class="py-6 flex items-center justify-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Loading leaderboard…</div>';
  } else if (rowsAll.length === 0) {
    body = leaderboardPeriod === 'month'
      ? `<div class="py-6 text-center text-xs text-audit-muted">No ratings from people with an account this month yet. ${me ? 'Yours could be first.' : ''}</div>`
      : `<div class="py-6 text-center text-xs text-audit-muted">No one with an account has submitted an audit yet. ${me ? 'Yours could be first.' : ''}</div>`;
  } else {
    body = `
      <ol class="divide-y divide-gray-100">${rows.map(rowHtml).join('')}</ol>
      ${meOutside ? `<div class="pt-1 border-t-2 border-dashed border-gray-200"><ol>${rowHtml(myRow)}</ol></div>` : ''}
      ${rowsAll.length > LEADERBOARD_TOP ? `<button type="button" onclick="toggleLeaderboardExpanded()" class="w-full mt-1 py-2 rounded-xl text-xs font-bold bg-gray-50 text-audit-ink hover:bg-gray-100 transition">${leaderboardExpanded ? 'Show top 10' : `Show top ${Math.min(LEADERBOARD_MAX, rowsAll.length)}`}</button>` : ''}`;
  }

  const foot = [];
  if (iAmHidden) foot.push('You are hidden from this list. You can change that on your <button type="button" onclick="switchView(\'account\')" class="font-bold text-audit-ink underline">Account</button> page.');
  if (!me) foot.push('Only people with an account appear here. <button type="button" onclick="switchView(\'account\')" class="font-bold text-audit-ink underline">Sign up</button> to get on the board.');
  if (anonCount > 0) foot.push(`Plus ${anonCount} audit${anonCount === 1 ? '' : 's'} from people without an account. Thank you too.`);

  return `
    <div id="leaderboard-card" class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-3 scroll-mt-24">
      <div class="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
        <div>
          <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Leaderboard</span>
          <h3 class="text-sm sm:text-base font-bold text-audit-ink inline-flex items-center">Top contributors by ${metricLabel}${hintIcon(leaderboardSort === 'km'
            ? 'Total length of the different roads someone has rated. Rating the same road again doesn\'t add to it.'
            : (leaderboardSort === 'audits' ? 'Every rating submitted counts, including repeat ratings of the same road.' : 'The number of different roads someone has rated. Ties are broken by kilometres, then ratings.'))}</h3>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center gap-0.5 p-0.5 rounded-full bg-gray-100" role="group" aria-label="Period">
          ${['all', 'month'].map(p => `<button type="button" onclick="setLeaderboardPeriod('${p}')" aria-pressed="${leaderboardPeriod === p}" class="px-2.5 py-1 rounded-full text-[11px] font-extrabold transition ${leaderboardPeriod === p ? 'bg-audit-accent text-audit-ink' : 'text-audit-slate hover:bg-white'}">${p === 'all' ? 'All time' : 'This month'}</button>`).join('')}
        </div>
        <div class="flex items-center gap-0.5 p-0.5 rounded-full border border-audit-line" role="group" aria-label="Rank by">
          ${sortBtn('roads', 'Roads')}${sortBtn('km', 'Kilometres')}${sortBtn('audits', 'Audits')}${sortBtn('junctions', 'Junctions')}
        </div>
      </div>
      ${body}
      ${foot.length ? `<div class="text-[11px] text-audit-muted space-y-0.5 pt-1">${foot.map(f => `<p>${f}</p>`).join('')}</div>` : ''}
    </div>`;
}

async function setShowOnLeaderboard(show) {
  if (!isSignedIn() || !isSupabaseReady()) return;
  const uid = currentUserId();
  try {
    const { error } = await supabaseClient.from('profiles').update({ show_on_leaderboard: Boolean(show) }).eq('id', uid);
    if (error) throw error;
    currentUserProfile = { ...(currentUserProfile || { id: uid, role: 'contributor' }), showOnLeaderboard: Boolean(show) };
    if (leaderboardNames) {
      if (show && currentUserProfile.username) leaderboardNames.set(uid, currentUserProfile.username);
      if (!show) leaderboardNames.delete(uid);
    }
    showBanner(show ? 'You are back on the public leaderboard.' : 'You are now hidden from the public leaderboard.', 'success', 3500);
  } catch (err) {
    const missing = /show_on_leaderboard|column|schema cache/i.test(String(err?.message || ''));
    showBanner(missing
      ? 'This setting needs the latest supabase-setup.sql to be run first.'
      : `Could not save that: ${err?.message || err}`, 'warn', 6000);
  }
  renderAccountView();
}

// =======================================================================
// 11c. FLAGGING AUDITS FOR REVIEW
// =======================================================================
const FLAG_REASONS = [
  { id: 'location', label: 'Wrong road or location' },
  { id: 'scores', label: 'Scores look wrong' },
  { id: 'duplicate', label: 'Duplicate of another audit' },
  { id: 'inappropriate', label: 'Inappropriate name or notes' },
  { id: 'other', label: 'Something else' }
];
const FLAGGED_KEY = 'sow_flagged_ids';
let flagDialogTarget = null;
let adminFlags = [];
let adminFlagsState = 'idle';   // idle | loading | ok | error
let adminFlagsError = '';

function flaggedByMe() {
  try { return new Set(JSON.parse(localStorage.getItem(FLAGGED_KEY) || '[]')); } catch (_) { return new Set(); }
}

function rememberFlagged(id) {
  try {
    const set = flaggedByMe(); set.add(String(id));
    localStorage.setItem(FLAGGED_KEY, JSON.stringify(Array.from(set).slice(-500)));
  } catch (_) { /* storage blocked: fine */ }
}

// Small button used in the road inspector and the read-only submission view
function flagButtonHtml(submissionId, variant = 'full') {
  const id = String(submissionId || '');
  if (!id) return '';
  const done = flaggedByMe().has(id);
  if (variant === 'icon') {
    return `<button type="button" ${done ? 'disabled' : `onclick="event.stopPropagation(); openFlagDialog('${escapeAttr(id)}')"`}
        title="${done ? 'You flagged this audit' : 'Flag this audit for review'}" aria-label="${done ? 'You flagged this audit' : 'Flag this audit for review'}"
        class="w-7 h-7 shrink-0 rounded-lg flex items-center justify-center transition ${done ? 'text-rose-600 cursor-default' : 'text-audit-muted hover:text-rose-600 hover:bg-rose-50'}">
        <svg viewBox="0 0 24 24" class="w-3.5 h-3.5" fill="${done ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"></path><path d="M5 4h11l-2 4 2 4H5"></path></svg>
      </button>`;
  }
  return done
    ? `<span class="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">Flagged</span>`
    : `<button type="button" onclick="openFlagDialog('${escapeAttr(id)}')"
        class="px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-audit-slate border border-gray-300 hover:text-rose-700 hover:border-rose-300 hover:bg-rose-50 transition">Flag</button>`;
}

function openFlagDialog(submissionId) {
  const id = String(submissionId || '');
  const found = loadSavedSubmissions().find(item => item.submission?.submissionId === id);
  if (!found) return;
  flagDialogTarget = id;
  const sub = found.submission;
  setElText('flag-modal-target', `${sub.roadName || 'Untitled road'} · ${id}`);
  const list = byId('flag-reason-list');
  if (list) {
    list.innerHTML = FLAG_REASONS.map((r, i) => `
      <label class="flex items-center gap-3 rounded-xl border border-audit-line px-3 py-2.5 cursor-pointer hover:bg-gray-50 has-[:checked]:border-audit-ink has-[:checked]:bg-audit-accent/15">
        <input type="radio" name="flag-reason" value="${r.id}" ${i === 0 ? 'checked' : ''} class="accent-audit-ink" />
        <span class="text-xs sm:text-sm font-bold text-audit-ink">${r.label}</span>
      </label>`).join('');
  }
  const note = byId('flag-note');
  if (note) note.value = '';
  setElText('flag-modal-error', '');
  const sendBtn = byId('flag-modal-send-btn');
  if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Send flag'; }
  byId('flag-modal')?.classList.remove('hidden');
  syncOverlayBackdropLock();
  setTimeout(() => byId('flag-reason-list')?.querySelector('input')?.focus(), 30);
}

function closeFlagDialog() {
  flagDialogTarget = null;
  byId('flag-modal')?.classList.add('hidden');
  syncOverlayBackdropLock();
}

async function submitFlag() {
  const id = flagDialogTarget;
  if (!id) return;
  const reason = document.querySelector('#flag-reason-list input[name="flag-reason"]:checked')?.value || 'other';
  const note = String(byId('flag-note')?.value || '').trim().slice(0, 500);
  if (findProfanity(note)) { setElText('flag-modal-error', 'Please remove offensive language from your note.'); byId('flag-note')?.focus(); return; }
  if (reason === 'other' && !note) {
    setElText('flag-modal-error', 'Please say briefly what is wrong.');
    byId('flag-note')?.focus();
    return;
  }
  if (!isSupabaseReady()) {
    setElText('flag-modal-error', 'The database is not connected, so flags cannot be sent right now.');
    return;
  }
  const sendBtn = byId('flag-modal-send-btn');
  if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = 'Sending…'; }
  try {
    const { error } = await withTimeout(
      supabaseClient.from('audit_flags').insert({ audit_id: id, reason, note: note || null }), 15000, 'Flag');
    if (error) throw error;
    rememberFlagged(id);
    closeFlagDialog();
    showBanner('Thanks. The Walking Project team will review this audit.', 'success', 4500);
    if (selectedSegmentId) renderInspectorForSegment(selectedSegmentId, byId('timing-filter-select')?.value || 'all');
    if (currentView === 'saved') renderSavedRoadsView();
  } catch (err) {
    const msg = String(err?.message || err || '');
    setElText('flag-modal-error', /audit_flags|relation|schema cache|does not exist/i.test(msg)
      ? 'Flagging is not set up on the database yet. Please use Mail the devs instead.'
      : `Could not send the flag: ${msg}`);
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Send flag'; }
  }
}

// ---- Admin side ----
async function loadAdminFlags() {
  if (!canModerate() || !isSupabaseReady()) return;
  adminFlagsState = 'loading';
  refreshAdminFlagsUi();
  try {
    const query = cols => withTimeout(supabaseClient.from('audit_flags').select(cols)
      .eq('status', 'open').order('created_at', { ascending: false }), 15000, 'Flags');
    let { data, error } = await query('id, audit_id, reason, note, created_at, user_id, status, reporter_role');
    // Database not updated for moderator flags yet
    if (error && /reporter_role/i.test(String(error.message || ''))) ({ data, error } = await query('id, audit_id, reason, note, created_at, user_id, status'));
    if (error) throw error;
    adminFlags = (Array.isArray(data) ? data : []).filter(f => f && f.status === 'open');
    adminFlagsState = 'ok';
  } catch (err) {
    adminFlagsState = 'error';
    adminFlagsError = String(err?.message || err || 'Unknown error');
  }
  refreshAdminFlagsUi();
}

function refreshAdminFlagsUi() {
  const slot = byId('admin-flags-slot');
  if (slot) slot.innerHTML = buildAdminFlagsHtml();
  if (currentView === 'saved') renderSavedRoadsView();
}

function openFlagCountsByAudit() {
  const m = new Map();
  if (adminFlagsState !== 'ok') return m;
  adminFlags.forEach(f => m.set(String(f.audit_id), (m.get(String(f.audit_id)) || 0) + 1));
  return m;
}

function inspectFlaggedAudit(id) {
  openSavedTabFromHeader();
  const input = byId('saved-search-input');
  if (input) input.value = `id:${id}`;
  expandedSubmissionIds.add(String(id));
  savedResultsLimit = SAVED_PAGE_SIZE;
  renderSavedRoadsView();
  setTimeout(() => byId(`saved-card-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
}

async function closeAuditFlags(auditId, status) {
  if (!canModerate()) return;
  const n = adminFlags.filter(f => String(f.audit_id) === String(auditId)).length;
  const ok = await requestUserConfirmation(
    status === 'resolved' ? 'Mark as fixed?' : 'Dismiss flags?',
    status === 'resolved'
      ? `This closes ${n} flag${n === 1 ? '' : 's'} on ${auditId}. Use it after you have edited or deleted the audit.`
      : `This closes ${n} flag${n === 1 ? '' : 's'} on ${auditId} without changing the audit.`,
    { confirmLabel: status === 'resolved' ? 'Mark fixed' : 'Dismiss', cancelLabel: 'Cancel', tone: 'neutral' });
  if (!ok) return;
  try {
    const { error } = await supabaseClient.from('audit_flags')
      .update({ status, resolved_at: new Date().toISOString(), resolved_by: currentUserId() })
      .eq('audit_id', auditId).eq('status', 'open');
    if (error) throw error;
    adminFlags = adminFlags.filter(f => String(f.audit_id) !== String(auditId));
    refreshAdminFlagsUi();
    showBanner(status === 'resolved' ? `Flags on ${auditId} marked as fixed.` : `Flags on ${auditId} dismissed.`, 'success', 3500);
  } catch (err) {
    showBanner(`Could not update the flags: ${err?.message || err}`, 'warn', 6000);
  }
}

function buildAdminFlagsHtml() {
  if (adminFlagsState === 'idle' || adminFlagsState === 'loading') {
    return '<div class="py-4 flex items-center justify-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Loading flags…</div>';
  }
  if (adminFlagsState === 'error') {
    return `<div class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950 space-y-1">
        <div><strong>Could not load flags.</strong> ${escapeHtml(adminFlagsError)}</div>
        <div>Make sure the latest <strong>supabase-setup.sql</strong> has been run (it creates the <code>audit_flags</code> table).</div>
        <button type="button" onclick="loadAdminFlags()" class="font-bold underline">Try again</button>
      </div>`;
  }
  if (adminFlags.length === 0) {
    return '<div class="rounded-xl border border-dashed border-gray-300 py-4 text-center text-xs text-audit-muted">No open flags. Nothing to review.</div>';
  }
  const subsById = new Map(loadSavedSubmissions().map(item => [String(item.submission?.submissionId || ''), item.submission]));
  const groups = new Map();
  adminFlags.forEach(f => {
    const k = String(f.audit_id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  });
  const reasonLabel = id => (FLAG_REASONS.find(r => r.id === id) || { label: id }).label;
  // Flags raised by moderators or admins come first
  const priority = flags => flags.some(f => f.reporter_role === 'moderator' || f.reporter_role === 'admin') ? 1 : 0;
  return Array.from(groups.entries())
    .sort((a, b) => priority(b[1]) - priority(a[1]) || b[1].length - a[1].length || String(b[1][0].created_at).localeCompare(String(a[1][0].created_at)))
    .map(([auditId, flags]) => {
      const fromMod = priority(flags) === 1;
      const sub = subsById.get(auditId);
      const reasons = new Map();
      flags.forEach(f => reasons.set(f.reason, (reasons.get(f.reason) || 0) + 1));
      const notes = flags.filter(f => f.note).slice(0, 3);
      const latest = flags.map(f => String(f.created_at || '')).sort().pop();
      return `
        <div class="rounded-xl border ${fromMod ? 'border-2 border-violet-500 bg-violet-50/40' : 'border-audit-line'} p-3 sm:p-3.5 space-y-2">
          <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
            <div class="min-w-0 space-y-1">
              <div class="flex items-center gap-2 flex-wrap">
                ${fromMod ? '<span class="px-2 py-0.5 rounded-md bg-violet-700 text-white text-[10px] font-extrabold uppercase tracking-wider">Priority · moderator flag</span>' : ''}
                <span class="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold tabular-nums">${flags.length} flag${flags.length === 1 ? '' : 's'}</span>
                <span class="px-2 py-0.5 rounded-md bg-audit-ink text-audit-accent text-[11px] font-bold tabular-nums">${escapeHtml(auditId)}</span>
                <span class="text-xs font-extrabold text-audit-ink truncate">${sub ? escapeHtml(sub.roadName || 'Untitled road') : '<span class="text-audit-muted">Audit no longer exists</span>'}</span>
              </div>
              <div class="text-[11px] text-audit-muted tabular-nums">${sub ? `${escapeHtml(sub.locality || '')} · Reviewer: ${escapeHtml(getEffectiveReviewerName(sub.reviewerName))} · ` : ''}last flagged ${escapeHtml(formatReportDate(latest.slice(0, 10)))}</div>
              <div class="flex flex-wrap gap-1.5">${Array.from(reasons.entries()).map(([r, c]) => `<span class="px-2 py-0.5 rounded-full bg-gray-100 text-audit-ink text-[11px] font-bold">${escapeHtml(reasonLabel(r))}${c > 1 ? ` ×${c}` : ''}</span>`).join('')}</div>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              ${sub ? `<button type="button" onclick="inspectFlaggedAudit('${escapeAttr(auditId)}')" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Inspect</button>
              <button type="button" onclick="loadSavedRoadForEditing('${escapeAttr(auditId)}')" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Edit</button>
              <button type="button" onclick="closeAuditFlags('${escapeAttr(auditId)}', 'resolved')" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-audit-ink text-white hover:bg-gray-800 transition">Mark fixed</button>` : ''}
              <button type="button" onclick="closeAuditFlags('${escapeAttr(auditId)}', 'dismissed')" class="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white text-audit-slate border border-gray-300 hover:bg-gray-50 transition">Dismiss</button>
            </div>
          </div>
          ${notes.length ? `<ul class="space-y-1">${notes.map(f => `<li class="rounded-lg bg-gray-50 px-2.5 py-1.5 text-xs text-audit-slate">${f.reporter_role === 'moderator' || f.reporter_role === 'admin' ? `<span class="font-extrabold text-violet-800">${roleLabel(f.reporter_role)}:</span> ` : ''}“${escapeHtml(f.note)}”</li>`).join('')}</ul>` : ''}
        </div>`;
    }).join('');
}

// =======================================================================
// 12. SUBMIT RATING & PUBLISH TO MAP DASHBOARD
// =======================================================================

// Submit, or with a waiting first footpath, submit both footpaths (first, then the opposite one
// on the same road)
async function submitRatingFlow() {
  if (!pendingFirstSide || isSubmittingAudit || currentSession?.isEditingSavedEntry) return submitCurrentRoadAudit();
  const second = currentSession, first = pendingFirstSide;
  syncFormInputsToSession();
  currentSession = first;
  const r1 = await submitCurrentRoadAudit({ chain: true });
  if (!r1) { currentSession = second; renderFieldAuditView(); return; }
  pendingFirstSide = null;
  second.isExistingRoad = true;
  second.roadId = r1.roadId;
  second.roadName = r1.sub.roadName;
  second.locality = r1.sub.locality;
  second.pathCoords = r1.sub.pathCoords.map(p => ({ ...p }));
  currentSession = second;
  await submitCurrentRoadAudit({ pairedWith: r1 });
}

async function submitCurrentRoadAudit(opts = {}) {
  try {
    if (isSessionReadOnly()) {
      requireSignedInForExistingEdit();
      return;
    }
    if (isSubmittingAudit) return;
    const wasEditingSavedEntry = Boolean(currentSession?.isEditingSavedEntry);

    const roadNameInput = byId('input-road-name');
    const dateInput = byId('input-audit-date');
    const locInput = byId('input-locality');
    const zoningSelect = byId('select-zoning');
    const densitySelect = byId('select-density');
    const revInput = byId('reviewer-name-input');

    if (roadNameInput) currentSession.roadName = roadNameInput.value;
    if (dateInput && dateInput.value) currentSession.auditDate = dateInput.value;
    if (currentSession.auditDate > getTodayIsoDate()) {
      showBanner('Audit date cannot be in the future.', 'warn');
      return;
    }
    if (locInput) currentSession.locality = locInput.value;
    if (zoningSelect) currentSession.zoning = zoningSelect.value;
    if (densitySelect) currentSession.density = densitySelect.value;
    if (revInput) currentSession.reviewerName = revInput.value;
    if (isSignedIn() && !wasEditingSavedEntry) currentSession.reviewerName = currentUserDisplayName();

    const trimmedName = (currentSession.roadName || '').trim();
    if (!trimmedName) {
      showBanner('Please enter a Street / Road Name before submitting.', 'warn');
      showSubmitFeedbackCard('Please enter a Street / Road Name before submitting.', 'warn');
      switchView('audit');
      wizardGoTo(1, { scroll: false });
      if (roadNameInput && typeof roadNameInput.focus === 'function') roadNameInput.focus();
      return;
    }

    const missingMeta = !ZONING_OPTIONS.includes(currentSession.zoning) ? ['Zoning', byId('zoning-chips')?.querySelector('button') || zoningSelect]
      : (!DENSITY_OPTIONS.includes(currentSession.density) ? ['Density Level', densitySelect]
        : (!ROAD_SIZE_IDS.includes(currentSession.roadSize) ? ['Road size', byId('select-road-size')]
          : (!TIMING_SLOTS.some(t => t.id === currentSession.timingSlot) ? ['the time of day you walked it', byId('timing-slot-buttons')?.querySelector('button')]
          : (currentSession.sidesAnswered === false ? ['whether both sides of the road are similar', byId('road-sides-field')?.querySelector('button')]
            : (currentSession.sideMode === 'one' && !SIDE_LABELS[currentSession.side] ? ['which side you are rating', byId('road-sides-field')?.querySelector('button')] : null)))));
    if (missingMeta) {
      const msg = `Please select ${missingMeta[0]} before submitting.`;
      showBanner(msg, 'warn');
      showSubmitFeedbackCard(msg, 'warn');
      switchView('audit');
      wizardShowStepFor(missingMeta[1]);
      if (missingMeta[1] && typeof missingMeta[1].focus === 'function') {
        missingMeta[1].focus();
        missingMeta[1].scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    const pts = getCurrentPathPoints();
    if (pts.length < 2) {
      showBanner(`Please click inside MMR to place at least 2 waypoints (Start and Stop) for "${trimmedName}".`, 'warn');
      showSubmitFeedbackCard(`Please place at least 2 waypoints inside MMR for "${trimmedName}".`, 'warn');
      switchView('audit');
      wizardGoTo(1, { scroll: false });
      focusRouteCard();
      return;
    }

    const mmrCheck = validateRouteWithinMMR(pts);
    if (!mmrCheck.ok) {
      showBanner(mmrCheck.message, 'warn');
      showSubmitFeedbackCard(mmrCheck.message, 'warn');
      switchView('audit');
      wizardGoTo(1, { scroll: false });
      focusRouteCard();
      return;
    }

    const unresolvedOverlap = pendingOverlaps()[0];
    if (unresolvedOverlap) {
      const msg = `Your route overlaps ${unresolvedOverlap.seg.roadName}, which is already rated. Choose "Rate ${unresolvedOverlap.seg.roadName} instead" or "It's a different stretch" above the map.`;
      showBanner(msg, 'warn');
      showSubmitFeedbackCard(msg, 'warn');
      switchView('audit');
      wizardGoTo(1, { scroll: false });
      renderOverlapWarning();
      focusRouteCard();
      return;
    }

    if (!validateParametersComplete(true)) return;
    const monsoonGapAtSubmit = monsoonMissing('street');
    if (monsoonGapAtSubmit.length) {
      wizardGoTo(3, { scroll: false });
      wizardFail(`Monsoon conditions: please answer ${monsoonGapAtSubmit.join(', ')}.`, byId('monsoon-card'));
      return;
    }

    if (!wasEditingSavedEntry) {
      const clash = await reviewerNameClash(currentSession.reviewerName);
      if (clash) {
        const box = byId('reviewer-name-input');
        const step = Number(box?.closest('[data-step]')?.dataset.step) || 2;
        wizardGoTo(step, { scroll: false });
        wizardFail(reviewerClashMessage(clash), box);
        return;
      }
    }

    const badText = profanityInRecord({ roadName: currentSession.roadName, locality: currentSession.locality, startName: currentSession.startName, stopName: currentSession.stopName,
      reviewerName: currentSession.reviewerName, notes: currentSession.notes, stretchNotes: currentSession.stretchNotes, monsoon: currentSession.monsoon });
    if (badText) { showBanner(PROFANITY_MSG, 'warn', 7000); return; }

    isSubmittingAudit = true;
    setSubmitButtonVisualState('submitting');

    const assignedRoadId = await resolveRoadIdForSubmission(trimmedName, currentSession.locality);
    const primaryReviewId = typeof currentSession.submissionId === 'string' && currentSession.submissionId.trim()
      ? currentSession.submissionId.trim()
      : generatePrimaryReviewId();

    const typedReviewer = String(currentSession.reviewerName || '').trim();
    const resolvedReviewerName = typedReviewer || (isSignedIn() && !wasEditingSavedEntry ? currentUserDisplayName() : getEffectiveReviewerName(''));
    // New audits belong to the signed-in account (if any); edits keep the original contributor.
    const ownerUserId = wasEditingSavedEntry ? (currentSession.userId || null) : currentUserId();

    const continueToOtherSide = false;  // the opposite footpath is now rated before submitting
    const finalizedSub = normalizeSubmission({
      ...currentSession,
      submissionId: primaryReviewId,
      roadId: assignedRoadId,
      roadName: trimmedName,
      locality: (currentSession.locality || '').trim() || 'Mumbai',
      zoning: normalizeZoningValue(currentSession.zoning),
      density: normalizeDensityValue(currentSession.density),
      pathCoords: pts,
      startCoord: pts[0],
      stopCoord: pts[pts.length - 1],
      // monsoon answers only for visits in the monsoon
      monsoon: monsoonApplies(currentSession.auditDate) ? normalizeMonsoon(currentSession.monsoon) : {},
      reviewerName: resolvedReviewerName,
      userId: ownerUserId,
      createdAt: wasEditingSavedEntry && currentSession.createdAt ? currentSession.createdAt : new Date().toISOString()
    });

    const existingSaved = loadSavedSubmissions();
    const filteredSaved = existingSaved.filter(item => item.submission?.submissionId !== finalizedSub.submissionId);
    const nextSaved = [
      {
        savedId: `saved-${finalizedSub.submissionId}`,
        savedAt: finalizedSub.createdAt,
        submission: finalizedSub
      },
      ...filteredSaved
    ];
    writeSavedSubmissions(nextSaved);

    allSegments = rebuildSegmentsFromSubmissions(nextSaved);
    persistSegmentsToStorage(allSegments);

    const targetSegment = allSegments.find(s => Number(s.roadId) === Number(assignedRoadId)) || null;
    if (targetSegment) {
      selectedSegmentId = targetSegment.id;
    }

    const medianRating = targetSegment && hasRecordedScore(targetSegment.overallMedian)
      ? Number(targetSegment.overallMedian)
      : computeSubmissionWeightedScore(finalizedSub);

    const cloudResult = await upsertSubmissionToSupabase(finalizedSub, medianRating, wasEditingSavedEntry);
    if (opts.chain) {  // first of two footpaths: the second is submitted next
      isSubmittingAudit = false;
      return { sub: finalizedSub, roadId: assignedRoadId, cloudResult };
    }

    applyFiltersAndRender();
    if (currentView === 'saved') renderSavedRoadsView();
    if (currentView === 'analytics') renderAnalyticsView(); else if (currentView === 'leaderboard') renderLeaderboardView();

    waypointPlacementPaused = false;
    currentSession = createBlankSession();
    if (wasEditingSavedEntry) {
      roadSourceMode = 'new';
      showExistingPicker = false;
    }

    isSubmittingAudit = false;
    setSubmitButtonVisualState('submitted');
    renderFieldAuditView();
    if (wasEditingSavedEntry) switchView('saved');

    if (cloudResult.ok) suggestNeighbourhood(finalizedSub.locality);
    const scoreVal = computeSubmissionWeightedScore(finalizedSub);
    const scoreLabel = hasRecordedScore(scoreVal) ? `${Number(scoreVal).toFixed(1)} / 100` : '—';
    const syncNote = cloudResult.ok
      ? 'Synced to Supabase.'
      : (cloudResult.detail || 'Saved locally in this browser.');

    const contributionNote = wasEditingSavedEntry
      ? ''
      : (isSignedIn() ? ' Added to your contributions.' : ' Tip: create a free account to track your contributions.');
    const successMsg = `Submitted "${finalizedSub.roadName}" (${finalizedSub.submissionId} · Road #${assignedRoadId} · ${scoreLabel}). ${syncNote}${contributionNote}`;
    if (wasEditingSavedEntry) {
      showBanner(successMsg, 'success', 6000);
      return { sub: finalizedSub, roadId: assignedRoadId, cloudResult };
    }
    // A window that stays until closed, so it isn't missed (especially on phones)
    const items = (opts.pairedWith ? [opts.pairedWith] : []).concat([{ sub: finalizedSub, roadId: assignedRoadId, cloudResult }]);
    showSubmitSuccess(items, contributionNote.trim());
    return { sub: finalizedSub, roadId: assignedRoadId, cloudResult };
  } catch (err) {
    isSubmittingAudit = false;
    setSubmitButtonVisualState('idle');
    surfaceRuntimeError('Submit rating', err);
  }
}

// =======================================================================
// 13. SAVED SUBMISSIONS, JUMP TO REVIEW, INLINE READ-ONLY INSPECT & EXPORT
// =======================================================================

function toggleSubmissionInspection(submissionId) {
  const idStr = String(submissionId || '').trim();
  if (!idStr) return;
  if (expandedSubmissionIds.has(idStr)) {
    expandedSubmissionIds.delete(idStr);
  } else {
    expandedSubmissionIds.add(idStr);
  }
  renderSavedRoadsView();
}

// ---- Success window after submitting ----
function showSubmitSuccess(items, contributionNote) {
  const m = byId('submit-success-modal'), body = byId('submit-success-body');
  if (!m || !body) return;
  const both = items.length > 1;
  const allSynced = items.every(it => it.cloudResult && it.cloudResult.ok);
  const firstId = items[0].sub.submissionId;
  const isJunction = Boolean(items[0].junction);
  body.innerHTML = `
    <div class="flex flex-col items-center text-center gap-2">
      <span class="w-14 h-14 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow">
        <svg class="w-8 h-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"></path></svg>
      </span>
      <h2 id="submit-success-title" class="text-xl font-extrabold text-audit-ink">${isJunction ? 'Junction rating submitted' : (both ? 'Both footpaths submitted' : 'Rating submitted')}</h2>
      <p class="text-sm text-audit-muted">${escapeHtml(isJunction ? items[0].sub.junctionName : items[0].sub.roadName)} · thank you for ${isJunction ? 'checking it' : 'walking it'}.</p>
    </div>
    <div class="space-y-2.5 mt-4">
      ${items.map(it => {
        const sc = it.junction ? computeJunctionScore(it.sub) : computeSubmissionWeightedScore(it.sub);
        const title = it.junction ? 'Junction safety' : (it.sub.sideMode === 'one' && SIDE_CHIP[it.sub.side] ? `Footpath ${SIDE_CHIP[it.sub.side].toLowerCase()}` : 'Whole road');
        return `<div class="rounded-2xl border border-audit-line bg-gray-50 px-4 py-3 space-y-2.5">
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0"><div class="text-sm font-bold text-audit-ink truncate">${escapeHtml(title)}</div>
              <div class="text-[11px] text-audit-muted tabular-nums">${escapeHtml(it.sub.submissionId)}</div></div>
            <div class="text-right shrink-0"><span class="text-2xl font-extrabold tabular-nums" style="color:${sc !== null ? scoreToColorHex(sc) : '#9CA3AF'}">${sc !== null ? sc.toFixed(1) : '—'}</span><span class="text-xs text-audit-muted"> / 100</span></div>
          </div>
          ${`<button type="button" onclick="${it.junction ? 'downloadJunctionReport' : 'successDownload'}(this, '${escapeAttr(it.sub.submissionId)}')"
            class="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-audit-ink/20 text-sm font-extrabold text-audit-ink hover:bg-gray-100">
            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5M4 19h16"></path></svg>
            <span>Download report card (PDF)</span>
          </button>`}
        </div>`;
      }).join('')}
    </div>
    ${shareBlockHtml(items, allSynced)}
    <p class="text-[11px] text-center mt-3 ${allSynced ? 'text-emerald-800' : 'text-amber-800'}">${allSynced ? 'Saved to the shared database.' : 'Saved in this browser. It will be shared when the connection works again.'}${contributionNote ? ' ' + escapeHtml(contributionNote) : ''}</p>
    <div class="grid grid-cols-2 gap-2.5 mt-4">
      <button type="button" onclick="closeSubmitSuccess(); ${isJunction ? `focusJunctionOnMap(${Number(items[0].sub.junctionId)})` : `seeSubmissionOnMap('${escapeAttr(firstId)}')`}" class="px-4 py-3 rounded-xl bg-audit-ink text-audit-accent text-sm font-extrabold hover:bg-gray-800">View on map</button>
      <button type="button" onclick="closeSubmitSuccess()" class="px-4 py-3 rounded-xl bg-audit-accent text-audit-ink text-sm font-extrabold hover:bg-audit-accentHover">${isJunction ? 'Rate another junction' : 'Rate another road'}</button>
    </div>`;
  hideBanner();
  m.classList.remove('hidden');
  setTimeout(() => m.querySelector('button')?.focus(), 30);
}

// ---- Share a rating: its score with a box in the score colour, and a link ----
let lastShare = null;
function shareSquare(v) {
  if (!hasRecordedScore(v)) return '⬜';
  const n = Number(v);
  return n >= 75 ? '🟩' : n >= 50 ? '🟨' : n >= 25 ? '🟧' : '🟥';
}
function shareLink(items, synced) {
  const base = /^https?:/.test(location.protocol) ? location.origin + location.pathname : 'https://sow.walkingproject.org/';
  if (!synced) return base;
  const it = items[0];
  return it.junction ? `${base}?junction=${encodeURIComponent(it.sub.junctionId)}&rating=${encodeURIComponent(it.sub.submissionId)}` : `${base}?rating=${encodeURIComponent(it.sub.submissionId)}`;
}
function myRatingCount() {
  const uid = currentUserId();
  if (!uid) return 0;
  let n = 0;
  try { n += loadSavedSubmissions().filter(x => String(x.submission?.userId || '') === uid).length; } catch (_) {}
  n += (junctionRatings || []).filter(r => String(r.userId || '') === uid).length;
  return n;
}
function buildShareText(items, synced) {
  const T = x => (window.sowI18n && window.sowI18n.t) ? window.sowI18n.t(x) : x;
  const first = items[0], isJ = Boolean(first.junction);
  const name = isJ ? first.sub.junctionName : first.sub.roadName;
  const place = first.sub.locality ? ` · ${first.sub.locality}` : '';
  const lines = [`🚶 ${T('Mumbai State of Walking Dashboard')}`, `${isJ ? '✖️' : '🛣️'} ${name}${place}`, ''];
  items.forEach(it => {
    const sc = it.junction ? computeJunctionScore(it.sub) : computeSubmissionWeightedScore(it.sub);
    const label = it.junction ? 'Junction safety' : (it.sub.sideMode === 'one' && SIDE_CHIP[it.sub.side] ? `Footpath ${SIDE_CHIP[it.sub.side].toLowerCase()}` : 'Whole road');
    lines.push(`${shareSquare(sc)} ${T(label)}: ${sc !== null ? sc.toFixed(1) : '—'}/100`);
  });
  const mine = myRatingCount();
  lines.push('');
  if (mine > 1) lines.push(T(`My ratings so far: ${mine}`));
  lines.push(T('Rate a street or junction near you:'));
  lines.push(shareLink(items, synced));
  return lines.join('\n');
}
function shareBlockHtml(items, synced) {
  lastShare = { text: buildShareText(items, synced), url: shareLink(items, synced) };
  const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-audit-line text-xs font-bold text-audit-ink hover:bg-gray-100';
  return `<div class="mt-4 rounded-2xl border border-audit-line bg-white px-4 py-3">
      <div class="flex items-center justify-between gap-2"><div class="text-sm font-extrabold text-audit-ink">Share your rating</div>
        <button type="button" onclick="shareRating('native')" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-audit-accent text-audit-ink text-xs font-extrabold hover:bg-audit-accentHover">
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7.5 7.5L12 3l4.5 4.5M5 13v6h14v-6"></path></svg><span>Share</span></button></div>
      <pre class="mt-2 whitespace-pre-wrap break-words text-[12px] leading-snug font-sans text-audit-ink bg-gray-50 rounded-xl px-3 py-2 select-all">${escapeHtml(lastShare.text)}</pre>
      <div class="grid grid-cols-4 gap-1.5 mt-2">
        <button type="button" class="${btn}" onclick="shareRating('whatsapp')">WhatsApp</button>
        <button type="button" class="${btn}" onclick="shareRating('x')">X</button>
        <button type="button" class="${btn}" onclick="shareRating('facebook')">Facebook</button>
        <button type="button" class="${btn}" onclick="shareRating('copy')"><span id="share-copy-label">Copy</span></button>
      </div>
      ${synced ? '' : '<p class="text-[11px] text-amber-800 mt-2">The link will open your rating once it reaches the shared database.</p>'}
    </div>`;
}
async function shareRating(how) {
  if (!lastShare) return;
  const { text, url } = lastShare;
  const enc = encodeURIComponent;
  if (how === 'native') {
    if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    how = 'copy';
  }
  if (how === 'copy') {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {
      try { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch (_) {}
    }
    const l = byId('share-copy-label'); if (l && ok) { l.textContent = 'Copied'; setTimeout(() => { l.textContent = 'Copy'; }, 1800); }
    showToast(ok ? 'Copied. Paste it anywhere to share.' : 'Could not copy. Select the text and copy it.', ok ? 'success' : 'info');
    return;
  }
  const target = how === 'whatsapp' ? `https://wa.me/?text=${enc(text)}`
    : how === 'x' ? `https://x.com/intent/tweet?text=${enc(text.replace(url, '').trim())}&url=${enc(url)}`
    : `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}&quote=${enc(text)}`;
  window.open(target, '_blank', 'noopener,noreferrer');
}

// ---- Opening a shared link: ?rating=ID (a road rating) or ?junction=ID ----
let pendingSharedLink = (() => {
  try {
    const q = new URLSearchParams(location.search);
    const rating = q.get('rating'), junction = q.get('junction');
    return rating || junction ? { rating, junction } : null;
  } catch (_) { return null; }
})();
function openSharedLinkIfReady() {
  const L = pendingSharedLink;
  if (!L) return;
  if (L.junction) {
    if (!allJunctions.some(j => j.junctionId === Number(L.junction))) return;
    pendingSharedLink = null;
    focusJunctionOnMap(Number(L.junction));
  } else if (L.rating) {
    if (!loadSavedSubmissions().some(x => x.submission?.submissionId === L.rating)) return;
    pendingSharedLink = null;
    seeSubmissionOnMap(L.rating);
  }
  try { history.replaceState(null, '', location.pathname + location.hash); } catch (_) {}
}

function closeSubmitSuccess() {
  byId('submit-success-modal')?.classList.add('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function successDownload(btn, id) {
  const label = btn?.querySelector('span');
  const old = label ? label.textContent : '';
  if (label) label.textContent = 'Preparing PDF…';
  if (btn) btn.disabled = true;
  try { await downloadReportCard(id); } finally {
    if (label) label.textContent = old;
    if (btn) btn.disabled = false;
  }
}

// "View on Map" after submitting: open the map on the road just rated
function viewSubmittedOnMap() {
  const id = byId('view-on-map-btn')?.dataset.submissionId || '';
  guardLeaveAuditForm(() => {
    if (id) seeSubmissionOnMap(id);
    else switchAppMode('dashboard');
  });
}

function seeSubmissionOnMap(submissionId) {
  try {
    const idStr = String(submissionId || '').trim();
    if (!idStr) return;
    const saved = loadSavedSubmissions();
    const found = saved.find(item => item.submission?.submissionId === idStr);
    if (!found) return;

    const targetRoadId = Number(found.submission?.roadId);
    let matchingSeg = Number.isFinite(targetRoadId)
      ? (allSegments || []).find(s => Number(s.roadId) === targetRoadId)
      : null;

    if (!matchingSeg) {
      allSegments = rebuildSegmentsFromSubmissions(saved);
      persistSegmentsToStorage(allSegments);
      matchingSeg = Number.isFinite(targetRoadId)
        ? (allSegments || []).find(s => Number(s.roadId) === targetRoadId) || null
        : (allSegments[0] || null);
    }

    appMode = 'dashboard';
    currentView = 'dashboard';
    inspectorOpen = true;
    syncModeAndViewVisibility();
    updateInspectorVisibility();

    const slotFilter = byId('timing-filter-select')?.value || 'all';
    if (matchingSeg) {
      selectedSegmentId = matchingSeg.id;
      applyFiltersAndRender();
      selectedJunctionId = null;
      selectSegment(matchingSeg.id, true);
    } else {
      applyFiltersAndRender();
    }

    setTimeout(() => {
      if (leafletMap) {
        try {
          leafletMap.invalidateSize();
          if (matchingSeg && Array.isArray(matchingSeg.pathCoords) && matchingSeg.pathCoords.length >= 2 && window.L) {
            leafletMap.fitBounds(window.L.latLngBounds(matchingSeg.pathCoords.map(p => [p.lat, p.lng])), {
              padding: [55, 55],
              maxZoom: 16
            });
          }
        } catch (_) {}
      }
      renderSegmentSidebarList(slotFilter);
    }, 60);
  } catch (err) {
    surfaceRuntimeError('See on Map', err);
  }
}

function getParamLevelLabel(paramDef, scoreVal, density = 'Medium Density', safetyDetail = null, sub = null) {
  const noFootpath = Boolean(sub && (sub.noFootpath || sub.widthBandCode === 'none'));
  if (noFootpath && paramDef.id === 'level') return 'Not asked: no footpath';
  if (!hasRecordedScore(scoreVal)) return 'Unrecorded';
  if (noFootpath && paramDef.id === 'continuity') return '0 · No footpath';
  if (noFootpath && paramDef.id === 'surface' && sub.surfaceUnpaved) return `${UNPAVED_EDGE.score} · ${UNPAVED_EDGE.title}`;
  if (paramDef.id === 'footpath' && sub && WIDTH_DENSITY_MATRIX.some(b => b.code === sub.widthBandCode)) {
    return `Width Band: ${getWidthBandByCode(sub.widthBandCode).fullLabel}`;
  }
  if (paramDef.id === 'personal_safety' && safetyDetail && safetyDetail.eyes !== null && safetyDetail.eyes !== undefined) {
    const eyesLvl = paramDef.levels.find(l => Number(l.score) === Number(safetyDetail.eyes));
    const light = SAFETY_LIGHTING_OPTIONS.find(o => o.id === safetyDetail.lighting);
    const lightTxt = !light || light.id === 'na' ? 'not assessed' : `${light.label} (${light.score})`;
    return `Eyes on street: ${eyesLvl ? eyesLvl.title : safetyDetail.eyes} | Lighting: ${lightTxt}`;
  }
  if (paramDef.id === 'level' && sub && sub.levelDetail && sub.levelDetail.ramps && sub.levelDetail.path) {
    const r = LEVEL_RAMP_OPTIONS.find(o => o.id === sub.levelDetail.ramps), pth = LEVEL_PATH_OPTIONS.find(o => o.id === sub.levelDetail.path);
    return `On the footpath: ${pth ? `${pth.label} (${pth.score})` : '-'} | At crossings: ${r ? (r.score === null ? r.label : `${r.label} (${r.score})`) : '-'}`;
  }
  if (paramDef.id === 'accessibility' && sub && sub.accessDetail && sub.accessDetail.move && sub.accessDetail.sight) {
    const a = ACCESS_MOVE_OPTIONS.find(o => o.id === sub.accessDetail.move), b = ACCESS_SIGHT_OPTIONS.find(o => o.id === sub.accessDetail.sight);
    return `On wheels: ${a ? `${a.label} (${a.score})` : '-'} | Low or no sight: ${b ? `${b.label} (${b.score})` : '-'}`;
  }
  if (paramDef.id === 'shade' && sub && sub.shadeDetail && sub.shadeDetail.shade && sub.shadeDetail.rest) {
    const sh = SHADE_PART_OPTIONS.find(o => o.id === sub.shadeDetail.shade), re = REST_PART_OPTIONS.find(o => o.id === sub.shadeDetail.rest);
    return `Shade: ${sh ? `${sh.label} (${sh.score})` : '-'} | Places to rest: ${re ? `${re.label} (${re.score})` : '-'}`;
  }
  if (paramDef.id === 'intersection' && sub && sub.crossingDetail && hasRecordedScore(sub.crossingDetail.across)) {
    const acrossLvl = crossingAcrossLevels(sub.roadSize).find(l => Number(l.score) === Number(sub.crossingDetail.across));
    const along = CROSSING_ALONG_OPTIONS.find(o => o.id === sub.crossingDetail.along);
    const alongTxt = !along ? 'not assessed' : (along.score === null ? along.label : `${along.label} (${along.score})`);
    return `Across the road: ${acrossLvl ? acrossLvl.title : sub.crossingDetail.across} | Along the way: ${alongTxt}`;
  }
  if (paramDef.id === 'footpath') {
    const bandCode = inferWidthBandCodeFromScore(Number(scoreVal), density);
    const band = getWidthBandByCode(bandCode);
    return `Width Band: ${band.fullLabel}`;
  }
  const levels = getParameterLevels(paramDef, density);
  const exact = levels.find(l => Number(l.score) === Number(scoreVal));
  if (exact) return exact.title;
  return `Score ${Number(scoreVal)} / 100`;
}

function buildReadOnlySubmissionFormHtml(sub) {
  const density = normalizeDensityValue(sub.density);
  const zoning = normalizeZoningValue(sub.zoning);
  const pts = normalizePathCoords(sub.pathCoords, sub.startCoord, sub.stopCoord);
  const distMeters = computePathLengthMeters(pts);
  const lengthLabel = distMeters === null
    ? '—'
    : (distMeters >= 1000 ? `${(distMeters / 1000).toFixed(2)} km (${distMeters} m)` : `${distMeters} m`);
  const slotLabel = TIMING_SLOTS.find(s => s.id === sub.timingSlot)?.label || sub.timingSlot || '—';
  const weightedScore = computeSubmissionWeightedScore(sub);

  const paramItemsHtml = PARAMETERS.map((p, idx) => {
    const rawScore = sub.scores?.[p.id];
    const hasSc = hasRecordedScore(rawScore);
    const numericScore = hasSc ? Number(rawScore) : 0;
    const barColor = hasSc ? scoreToColorHex(numericScore) : '#94A3B8';
    const barWidth = hasSc ? Math.max(0, Math.min(100, numericScore)) : 0;
    const weightedPts = hasSc ? (numericScore * p.weight) / 100 : 0;
    const levelLabel = getParamLevelLabel(p, rawScore, density, sub.safetyDetail, sub);
    const noteText = String(sub.notes?.[p.id] || '').trim();
    const weightTooltip = `Parameter weight: ${p.weight}%`;

    return `
      <li class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-3">
        <div class="min-w-0">
          <div class="text-xs sm:text-sm font-bold text-audit-ink">${escapeHtml(p.name)} <span class="font-semibold text-audit-muted tabular-nums" title="${escapeAttr(weightTooltip)}">· ${p.weight}%</span></div>
          <div class="text-[11px] sm:text-xs text-audit-muted mt-0.5">${hasSc ? escapeHtml(String(levelLabel || '').replace(/^\d+(\.\d+)?\s*·\s*/, '')) : 'Not rated'}</div>
          ${noteText ? `<p class="mt-1.5 pl-2.5 border-l-2 border-audit-accent text-xs text-audit-slate">${escapeHtml(noteText)}</p>` : ''}
        </div>
        <div class="w-16 sm:w-20 text-right tabular-nums">
          <div class="text-base sm:text-lg font-extrabold leading-none" style="color:${barColor}">${hasSc ? numericScore : '—'}</div>
          <div class="mt-1.5 h-1 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full" style="width:${barWidth}%; background-color:${barColor}"></div></div>
          ${hasSc ? `<div class="mt-1 text-[10px] text-audit-muted">${weightedPts.toFixed(1)} pts</div>` : ''}
        </div>
      </li>
    `;
  }).join('');

  const combinedScore = computeSubmissionWeightedScore(sub);
  const hasCombinedScore = hasRecordedScore(combinedScore);
  const combinedScoreColor = hasCombinedScore ? scoreToColorHex(Number(combinedScore)) : '#6B7280';
  const scoredParamsCount = PARAMETERS.filter(p => hasRecordedScore(sub.scores?.[p.id])).length;

  return `
    <div class="mt-4 pt-4 border-t border-audit-line space-y-4 bg-gray-50/70 rounded-xl p-3.5 sm:p-4" role="region" aria-label="Read-Only Submitted Audit Form">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-audit-ink text-audit-accent">
            Read-Only Submitted Form
          </span>
          <span class="text-xs font-bold text-audit-ink tabular-nums">${escapeHtml(sub.submissionId)}</span>
          ${sub.roadId ? `<span class="text-xs text-audit-muted tabular-nums">· Road #${escapeHtml(sub.roadId)}</span>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-2">
          ${flagButtonHtml(sub.submissionId)}
          <button type="button" onclick="downloadReportCard('${escapeAttr(sub.submissionId)}')"
            class="px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-audit-ink border border-audit-ink/20 hover:bg-gray-50 transition">
            Report card (PDF)
          </button>
          <button type="button" onclick="seeSubmissionOnMap('${escapeAttr(sub.submissionId)}')"
            class="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">
            See on map
          </button>
          <button type="button" onclick="toggleSubmissionInspection('${escapeAttr(sub.submissionId)}')"
            class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-200 text-audit-ink hover:bg-gray-300 transition">
            Close
          </button>
        </div>
      </div>

      <!-- Read-Only Metadata Summary -->
      <div class="rounded-xl border border-audit-line bg-white p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div>
          <span class="block text-[10px] font-bold uppercase tracking-wider text-audit-muted">Street / Road Name</span>
          <span class="font-bold text-audit-ink">${escapeHtml(sub.roadName || 'Untitled Road')}</span>
        </div>
        <div>
          <span class="block text-[10px] font-bold uppercase tracking-wider text-audit-muted">Ward / Area</span>
          <span class="font-semibold text-audit-ink">${escapeHtml(sub.locality || 'Mumbai')}</span>
        </div>
        <div>
          <span class="block text-[10px] font-bold uppercase tracking-wider text-audit-muted">Audit Date &amp; Slot</span>
          <span class="font-semibold text-audit-ink tabular-nums">${escapeHtml(sub.auditDate || '—')} · ${escapeHtml(slotLabel)}</span>
        </div>
        <div>
          <span class="block text-[10px] font-bold uppercase tracking-wider text-audit-muted">Weighted Score</span>
          <span class="font-extrabold text-sm text-audit-ink tabular-nums">${formatScoreDisplay(weightedScore)}${hasRecordedScore(weightedScore) ? ' / 100' : ''}</span>
        </div>
        <div>
          <span class="block text-[10px] font-bold uppercase tracking-wider text-audit-muted">Zoning &amp; Density</span>
          <span class="font-semibold text-audit-ink">${escapeHtml(zoning)} · ${escapeHtml(density)}</span>
        </div>
        <div>
          <span class="block text-[10px] font-bold uppercase tracking-wider text-audit-muted">Reviewer</span>
          <span class="font-semibold text-audit-ink">${escapeHtml(getEffectiveReviewerName(sub.reviewerName))}</span>
        </div>
        <div>
          <span class="block text-[10px] font-bold uppercase tracking-wider text-audit-muted">Route Waypoints &amp; Length</span>
          <span class="font-semibold text-audit-ink tabular-nums">${pts.length} pts · ${escapeHtml(lengthLabel)}</span>
        </div>
      </div>

      <!-- Route map of this submission -->
      <div class="rounded-xl border border-audit-line bg-white p-3 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">Audited route</span>
          <span class="flex items-center gap-3 text-[11px] text-audit-slate tabular-nums">
            <span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full" style="background:#16A34A"></span>Start</span>
            <span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full" style="background:#DC2626"></span>Stop</span>
            <span>${escapeHtml(lengthLabel)}</span>
          </span>
        </div>
        <div class="inspect-route-map h-56 sm:h-72 w-full rounded-lg overflow-hidden bg-gray-100 border border-gray-200" data-inspect-map="${escapeAttr(sub.submissionId)}" aria-label="Map of the audited route"></div>
      </div>

      <!-- Parameter scores: one row each -->
      <div class="rounded-2xl border border-audit-line bg-white px-4 py-3">
        <div class="flex items-baseline justify-between gap-2 pb-1 border-b border-audit-line">
          <h4 class="text-xs sm:text-sm font-extrabold text-audit-ink inline-flex items-center">Parameter scores${hintIcon('Each rating is out of 100. Points = rating × weight; together they make this rating\'s overall score.')}</h4>
          <span class="text-[11px] text-audit-muted tabular-nums">${scoredParamsCount} of ${PARAMETERS.length} rated · out of 100</span>
        </div>
        <ul class="divide-y divide-gray-100">
          ${paramItemsHtml}
        </ul>
      </div>

      <!-- Combined Walkability Score Summary Above Bottom Close Button -->
      <div class="rounded-2xl border border-audit-line bg-white px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <span class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted block">Combined Walkability Score</span>
          <span class="text-xs text-audit-slate tabular-nums">Weighted across ${scoredParamsCount} of ${PARAMETERS.length} scored parameters</span>
        </div>
        <div class="text-lg sm:text-xl font-extrabold tabular-nums" style="color:${combinedScoreColor}">
          ${hasCombinedScore ? `${Number(combinedScore).toFixed(1)} <span class="text-xs font-semibold text-audit-muted">/ 100</span>` : '—'}
        </div>
      </div>

      <div class="flex items-center justify-end gap-2 pt-1">
        <button type="button" onclick="seeSubmissionOnMap('${escapeAttr(sub.submissionId)}')"
          class="px-3.5 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">
          See on map
        </button>
        <button type="button" onclick="toggleSubmissionInspection('${escapeAttr(sub.submissionId)}')"
          class="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-audit-ink text-white hover:bg-gray-800 transition">
          Close
        </button>
      </div>
    </div>
  `;
}

// ---- Submissions search: free text across every field + field:value tokens + filter panel ----
const SAVED_PAGE_SIZE = 50;
let savedResultsLimit = SAVED_PAGE_SIZE;
let savedFiltersOpen = false;
const inspectMapInstances = new Map();

function toggleSavedFiltersPanel(force) {
  savedFiltersOpen = typeof force === 'boolean' ? force : !savedFiltersOpen;
  const panel = byId('saved-filters-panel');
  const btn = byId('saved-filters-toggle-btn');
  if (panel) panel.classList.toggle('hidden', !savedFiltersOpen);
  if (btn) btn.setAttribute('aria-expanded', savedFiltersOpen ? 'true' : 'false');
}

function readSavedFilterValues() {
  return {
    slot: byId('saved-filter-slot')?.value || '',
    zoning: byId('saved-filter-zoning')?.value || '',
    density: byId('saved-filter-density')?.value || '',
    score: byId('saved-filter-score')?.value || '',
    account: byId('saved-filter-account')?.value || '',
    from: byId('saved-filter-from')?.value || '',
    to: byId('saved-filter-to')?.value || ''
  };
}

function onSavedFilterChange() {
  savedResultsLimit = SAVED_PAGE_SIZE;
  renderSavedRoadsView();
}

function resetSavedFilters() {
  ['saved-filter-slot', 'saved-filter-zoning', 'saved-filter-density', 'saved-filter-score', 'saved-filter-account', 'saved-filter-from', 'saved-filter-to', 'saved-search-input']
    .forEach(id => { const el = byId(id); if (el) el.value = ''; });
  onSavedFilterChange();
}

// Splits a query into tokens: plain words, "quoted phrases", field:value, score>70 / score<=40.
function parseSavedSearchQuery(raw) {
  const tokens = [];
  const re = /([a-z#]+)\s*(>=|<=|:|>|<|=)\s*("[^"]*"|[^\s"]+)|#(\d+)|"([^"]*)"|(\S+)/gi;
  let m;
  const text = String(raw || '');
  while ((m = re.exec(text)) !== null) {
    if (m[1]) {
      tokens.push({ field: m[1].toLowerCase(), op: m[2], value: m[3].replace(/^"|"$/g, '').toLowerCase().trim() });
    } else if (m[4]) {
      tokens.push({ field: 'roadid', op: ':', value: m[4] });
    } else if (m[5] !== undefined) {
      if (m[5].trim()) tokens.push({ field: '', op: ':', value: m[5].toLowerCase().trim() });
    } else if (m[6]) {
      tokens.push({ field: '', op: ':', value: m[6].toLowerCase() });
    }
  }
  return tokens.filter(t => t.value !== '');
}

// Pre-computes the lower-case text of each searchable field of a submission.
function buildSubmissionSearchIndex(sub) {
  const slotLabel = TIMING_SLOTS.find(s => s.id === sub.timingSlot)?.label || sub.timingSlot || '';
  const score = computeSubmissionWeightedScore(sub);
  const notesBlob = PARAMETERS.map(p => sub.notes?.[p.id] || '').join(' ');
  const pts = normalizePathCoords(sub.pathCoords, sub.startCoord, sub.stopCoord);
  const lengthM = computePathLengthMeters(pts);
  const lower = v => String(v ?? '').toLowerCase();
  const fields = {
    id: lower(sub.submissionId),
    roadid: lower(sub.roadId),
    road: lower(sub.roadName),
    area: lower(`${sub.locality || ''} ${canonicalNeighbourhood(sub.locality)}`),
    zoning: lower(normalizeZoningValue(sub.zoning)),
    density: lower(normalizeDensityValue(sub.density)),
    slot: lower(`${sub.timingSlot || ''} ${slotLabel}`),
    reviewer: lower(getEffectiveReviewerName(sub.reviewerName)),
    notes: lower(notesBlob),
    date: lower(`${sub.auditDate || ''} ${formatReportDate(sub.auditDate)}`),
    account: sub.userId ? 'account signed-in' : 'anonymous guest'
  };
  fields.all = Object.values(fields).join(' ') + ` road #${fields.roadid} ${lengthM ?? ''}m`;
  return { fields, score: hasRecordedScore(score) ? Number(score) : null };
}

const SAVED_FIELD_ALIASES = {
  id: 'id', review: 'id', rev: 'id',
  roadid: 'roadid', rid: 'roadid', '#': 'roadid',
  road: 'road', name: 'road', street: 'road',
  area: 'area', ward: 'area', locality: 'area', neighbourhood: 'area', neighborhood: 'area',
  zoning: 'zoning', zone: 'zoning',
  density: 'density',
  slot: 'slot', time: 'slot', timing: 'slot',
  reviewer: 'reviewer', by: 'reviewer', auditor: 'reviewer',
  notes: 'notes', note: 'notes',
  date: 'date', on: 'date'
};

function submissionMatchesTokens(index, tokens) {
  return tokens.every(t => {
    if (t.field === 'score') {
      const n = Number(t.value);
      if (!Number.isFinite(n) || index.score === null) return false;
      if (t.op === '>') return index.score > n;
      if (t.op === '>=') return index.score >= n;
      if (t.op === '<') return index.score < n;
      if (t.op === '<=') return index.score <= n;
      return Math.abs(index.score - n) < 0.05 || String(index.score.toFixed(1)).startsWith(t.value);
    }
    const key = SAVED_FIELD_ALIASES[t.field];
    if (t.field && key) {
      if (key === 'roadid') return index.fields.roadid === t.value.replace(/^#/, '');
      return index.fields[key].includes(t.value);
    }
    // Unknown "field:value" -> treat the whole thing as free text
    const needle = t.field ? `${t.field}${t.op}${t.value}` : t.value;
    return index.fields.all.includes(needle);
  });
}

function submissionMatchesFilters(sub, index, f) {
  if (f.slot && sub.timingSlot !== f.slot) return false;
  if (f.zoning && normalizeZoningValue(sub.zoning) !== f.zoning) return false;
  if (f.density && normalizeDensityValue(sub.density) !== f.density) return false;
  if (f.score) {
    const sc = index.score;
    if (sc === null) return false;
    if (f.score === 'good' && sc < 70) return false;
    if (f.score === 'moderate' && (sc < 40 || sc >= 70)) return false;
    if (f.score === 'poor' && sc >= 40) return false;
  }
  if (f.account === 'account' && !sub.userId) return false;
  if (f.account === 'anonymous' && sub.userId) return false;
  if (f.account === 'mine' && (!currentUserId() || sub.userId !== currentUserId())) return false;
  if (f.from && String(sub.auditDate || '') < f.from) return false;
  if (f.to && String(sub.auditDate || '') > f.to) return false;
  return true;
}

function getFilteredSavedSubmissions() {
  const allSaved = loadSavedSubmissions();
  const tokens = parseSavedSearchQuery(byId('saved-search-input')?.value || '');
  const filters = readSavedFilterValues();
  const filtered = allSaved.filter(item => {
    const sub = item.submission || {};
    const index = buildSubmissionSearchIndex(sub);
    item.__score = index.score;
    return submissionMatchesTokens(index, tokens) && submissionMatchesFilters(sub, index, filters);
  });
  return { allSaved, filtered, tokens, filters };
}

function destroyInspectMaps() {
  inspectMapInstances.forEach(m => { try { m.remove(); } catch (_) {} });
  inspectMapInstances.clear();
}

// Draws the audited route on a small map inside each open "Inspect" panel.
function mountInspectMaps() {
  const containers = Array.from(document.querySelectorAll('[data-inspect-map]'));
  if (!containers.length) return;
  const byIdMap = new Map(loadSavedSubmissions().map(item => [String(item.submission?.submissionId || ''), item.submission]));
  containers.forEach(el => {
    const sub = byIdMap.get(el.getAttribute('data-inspect-map'));
    if (!sub) return;
    const pts = normalizePathCoords(sub.pathCoords, sub.startCoord, sub.stopCoord);
    const color = scoreToColorHex(computeSubmissionWeightedScore(sub));
    if (pts.length === 0) {
      el.innerHTML = '<div class="h-full flex items-center justify-center text-xs text-audit-muted">No route recorded for this submission.</div>';
      return;
    }
    if (window.L && typeof window.L.map === 'function') {
      try {
        const map = window.L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false });
        window.L.tileLayer(TILE_CONFIGS.street.url, baseTileOptions(TILE_CONFIGS.street)).addTo(map);
        const latLngs = (pts.length >= 3 ? buildSmoothCurve(pts, 14) : pts).map(p => [p.lat, p.lng]);
        if (latLngs.length >= 2) {
          window.L.polyline(latLngs, { color: '#FFFFFF', weight: 9, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map);
          window.L.polyline(latLngs, { color, weight: 5, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map);
        }
        window.L.circleMarker([pts[0].lat, pts[0].lng], { radius: 6, color: '#FFFFFF', weight: 2, fillColor: '#16A34A', fillOpacity: 1 })
          .bindTooltip('Start', { direction: 'top' }).addTo(map);
        if (pts.length > 1) {
          const last = pts[pts.length - 1];
          window.L.circleMarker([last.lat, last.lng], { radius: 6, color: '#FFFFFF', weight: 2, fillColor: '#DC2626', fillOpacity: 1 })
            .bindTooltip('Stop', { direction: 'top' }).addTo(map);
        }
        const bounds = window.L.latLngBounds(pts.map(p => [p.lat, p.lng]));
        map.fitBounds(bounds, { padding: [24, 24], maxZoom: 17 });
        setTimeout(() => { try { map.invalidateSize(); map.fitBounds(bounds, { padding: [24, 24], maxZoom: 17 }); } catch (_) {} }, 60);
        inspectMapInstances.set(el.getAttribute('data-inspect-map'), map);
        return;
      } catch (_) { /* fall through to the static image */ }
    }
    // Map library unavailable: draw a static route image instead.
    el.innerHTML = '<div class="h-full flex items-center justify-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Drawing route…</div>';
    renderReportMapImage(pts, color, 900, 360).then(img => {
      el.innerHTML = img
        ? `<img src="${img.dataUrl}" alt="Audited route map" class="w-full h-full" style="object-fit:cover" />`
        : '<div class="h-full flex items-center justify-center text-xs text-audit-muted">Route map unavailable.</div>';
    }).catch(() => {
      el.innerHTML = '<div class="h-full flex items-center justify-center text-xs text-audit-muted">Route map unavailable.</div>';
    });
  });
}

function showMoreSavedResults() {
  savedResultsLimit += SAVED_PAGE_SIZE;
  renderSavedRoadsView();
}

function renderSavedRoadsView() {
  // Admins and moderators: the Manage tab replaces the list
  if (typeof renderSavedTabs === 'function') {
    renderSavedTabs();
    savedTab = 'list';
  }
  if (typeof renderJunctionSubmissions === 'function') setTimeout(renderJunctionSubmissions, 0);
  const container = byId('saved-roads-list');
  if (!container) return;

  renderSignedInJumpToReviewSlot();
  destroyInspectMaps();

  const summaryEl = byId('saved-results-summary');
  const moreSlot = byId('saved-more-slot');
  const filterCountEl = byId('saved-filters-count');

  if (isInitialDataLoading) {
    container.innerHTML = loadingBlockHtml('Loading submissions…');
    if (summaryEl) summaryEl.textContent = '';
    if (moreSlot) moreSlot.innerHTML = '';
    return;
  }

  const sortBy = byId('saved-sort-select')?.value || 'newest';
  const canManage = canModerate();
  const canDeleteSaved = isAdminUser();
  const { allSaved, filtered, tokens, filters } = getFilteredSavedSubmissions();

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  if (filterCountEl) {
    filterCountEl.textContent = String(activeFilterCount);
    filterCountEl.classList.toggle('hidden', activeFilterCount === 0);
  }

  filtered.sort((a, b) => {
    const subA = a.submission || {};
    const subB = b.submission || {};
    const scoreA = a.__score;
    const scoreB = b.__score;
    if (sortBy === 'oldest') return new Date(a.savedAt || 0) - new Date(b.savedAt || 0);
    if (sortBy === 'audit-newest') return String(subB.auditDate || '').localeCompare(String(subA.auditDate || ''));
    if (sortBy === 'audit-oldest') return String(subA.auditDate || '').localeCompare(String(subB.auditDate || ''));
    if (sortBy === 'score-high') return (scoreB ?? -1) - (scoreA ?? -1);
    if (sortBy === 'score-low') return (scoreA ?? 999) - (scoreB ?? 999);
    if (sortBy === 'name-asc') return String(subA.roadName || '').localeCompare(String(subB.roadName || ''));
    if (sortBy === 'road-id') return (Number(subA.roadId) || 0) - (Number(subB.roadId) || 0);
    return new Date(b.savedAt || 0) - new Date(a.savedAt || 0);
  });

  const searching = tokens.length > 0 || activeFilterCount > 0;
  if (summaryEl) {
    summaryEl.textContent = allSaved.length === 0
      ? ''
      : (searching
        ? `${filtered.length} of ${allSaved.length} submission${allSaved.length === 1 ? '' : 's'} match`
        : `${allSaved.length} submission${allSaved.length === 1 ? '' : 's'}`);
  }

  if (filtered.length === 0) {
    if (moreSlot) moreSlot.innerHTML = '';
    container.innerHTML = `
      <div class="bg-white rounded-2xl border border-dashed border-gray-300 p-8 sm:p-10 text-center space-y-2">
        <div class="text-base font-bold text-audit-ink">
          ${allSaved.length === 0 ? 'No saved submissions yet' : 'No submissions match your search'}
        </div>
        <p class="text-xs sm:text-sm text-audit-muted max-w-md mx-auto">
          ${allSaved.length === 0 ? 'No submissions are currently in the database.' : 'Try fewer words, or reset the filters.'}
        </p>
        ${allSaved.length > 0 ? `<button type="button" onclick="resetSavedFilters()" class="mt-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">Reset search &amp; filters</button>` : ''}
      </div>
    `;
    return;
  }

  // Keep any entry that is open for inspection visible even beyond the page limit.
  const shown = filtered.filter((item, idx) => idx < savedResultsLimit || expandedSubmissionIds.has(String(item.submission?.submissionId || '')));

  if (canManage && adminFlagsState === 'idle') setTimeout(loadAdminFlags, 0);
  const flagCounts = openFlagCountsByAudit();
  container.innerHTML = shown.map(item => {
    const sub = item.submission || {};
    const subId = String(sub.submissionId || '');
    const score = item.__score;
    const isExpanded = expandedSubmissionIds.has(subId);
    const actionButtonsHtml = canManage
      ? `
        <button type="button" onclick="toggleSubmissionInspection('${escapeAttr(subId)}')"
          class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">
          ${isExpanded ? 'Close' : 'Inspect'}
        </button>
        <button type="button" onclick="loadSavedRoadForEditing('${escapeAttr(subId)}')"
          class="px-3 py-1.5 rounded-lg text-xs font-bold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">
          Edit
        </button>
        ${canDeleteSaved ? `<button type="button" onclick="deleteSavedRoad('${escapeAttr(subId)}')"
          class="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition">
          Delete
        </button>` : ''}
      `
      : `
        <button type="button" onclick="toggleSubmissionInspection('${escapeAttr(subId)}')"
          class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">
          ${isExpanded ? 'Close' : 'Inspect'}
        </button>
      `;
    const openFlags = canManage ? (flagCounts.get(subId) || 0) : 0;
    const flagChip = openFlags
      ? `<button type="button" onclick="openAdminTab('flags')" class="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">${openFlags} flag${openFlags === 1 ? '' : 's'}</button>`
      : '';
    const oldChip = !isRatingCurrent(sub)
      ? '<span class="px-2 py-0.5 rounded-md bg-gray-200 text-audit-slate text-[10px] font-bold" title="Ratings older than two years no longer count towards the map">Over 2 years old · not counted</span>'
      : '';
    const accountChip = sub.userId
      ? (sub.userId === currentUserId()
        ? '<span class="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">You</span>'
        : '<span class="px-2 py-0.5 rounded-md bg-gray-100 text-audit-slate text-[10px] font-bold">Account</span>')
      : '';

    return `
      <article id="saved-card-${escapeAttr(subId)}" class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 transition">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div class="space-y-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-md bg-audit-ink text-audit-accent text-[11px] font-bold tabular-nums">${escapeHtml(subId)}</span>
              ${sub.roadId ? `<span class="px-2 py-0.5 rounded-md bg-gray-100 text-audit-slate text-[11px] font-bold tabular-nums">Road #${escapeHtml(sub.roadId)}</span>` : ''}
              ${accountChip}
              ${flagChip}
              ${oldChip}
              <span class="text-sm sm:text-base font-extrabold text-audit-ink truncate">${escapeHtml(sub.roadName || 'Untitled Road')}</span>
              ${zoningBadgeHtml(normalizeZoningValue(sub.zoning))}
              <span class="text-xs text-audit-muted">${escapeHtml(sub.locality || 'Mumbai')} · ${escapeHtml(normalizeDensityValue(sub.density))}${sub.roadSize ? ` · ${escapeHtml(roadSizeShort(sub.roadSize))}` : ''}${sideDescription(sub) ? ` · ${escapeHtml(sideDescription(sub))}` : ''}</span>
            </div>
            <div class="text-xs text-audit-muted tabular-nums">
              ${escapeHtml(sub.auditDate || '')} · ${escapeHtml((sub.timingSlot || '').toUpperCase())} · Reviewer: ${escapeHtml(getEffectiveReviewerName(sub.reviewerName))}
            </div>
          </div>

          <div class="flex items-center gap-2 flex-wrap shrink-0">
            <div class="text-right mr-1">
              <div class="text-lg font-extrabold tabular-nums" style="color:${score !== null ? scoreToColorHex(score) : '#14181F'}">${formatScoreDisplay(score)}</div>
              <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">${score !== null ? 'Score / 100' : 'Unscored'}</div>
            </div>
            ${actionButtonsHtml}
          </div>
        </div>

        ${isExpanded ? buildReadOnlySubmissionFormHtml(sub) : ''}
      </article>
    `;
  }).join('');

  if (moreSlot) {
    const remaining = filtered.length - shown.length;
    moreSlot.innerHTML = remaining > 0
      ? `<div class="flex flex-col items-center gap-1.5">
           <button type="button" onclick="showMoreSavedResults()" class="px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-white text-audit-ink border border-audit-line hover:bg-gray-50 shadow-xs transition">
             Show ${Math.min(SAVED_PAGE_SIZE, remaining)} more
           </button>
           <span class="text-[11px] text-audit-muted tabular-nums">Showing ${shown.length} of ${filtered.length}</span>
         </div>`
      : '';
  }

  setTimeout(mountInspectMaps, 0);
}

function jumpToReviewFromFilter(event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  if (!canModerate()) {
    showBanner('Jump to Review is for admins and moderators. Sign in with one of those accounts.', 'warn', 4500);
    return;
  }
  const inputEl = byId('saved-search-input');
  const query = String(inputEl?.value || '').trim();
  if (!query) {
    showBanner('Type a Review ID (e.g., REV-...) or road name in the filter box first.', 'info', 3000);
    inputEl?.focus?.();
    return;
  }

  const qLower = query.toLowerCase();
  const { filtered } = getFilteredSavedSubmissions();
  // Prefer an exact Review ID, then the first entry the search returns.
  const match = filtered.find(item => String(item.submission?.submissionId || '').toLowerCase() === qLower) || filtered[0];

  if (!match) {
    showBanner(`No review entry found matching "${query}".`, 'warn', 3500);
    return;
  }

  // Make sure the matching card is rendered even if it sits past the "Show more" limit.
  savedResultsLimit = Math.max(savedResultsLimit, filtered.length);
  renderSavedRoadsView();
  const targetId = String(match.submission.submissionId);
  const cardEl = byId(`saved-card-${targetId}`);
  if (cardEl && typeof cardEl.scrollIntoView === 'function') {
    cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    cardEl.classList.add('ring-2', 'ring-audit-accent');
    setTimeout(() => cardEl.classList.remove('ring-2', 'ring-audit-accent'), 2200);
  }
  showBanner(`Jumped to ${targetId} (${match.submission.roadName || 'Road'}).`, 'success', 3000);
}

async function loadSavedRoadForEditing(submissionId) {
  if (typeof setRateKind === 'function') setRateKind('street');
  const session = await verifyEditorSession('edit saved submissions');
  if (!session) return;
  const saved = loadSavedSubmissions();
  const found = saved.find(item => item.submission?.submissionId === submissionId);
  if (!found) return;
  waypointPlacementPaused = false;
  roadSourceMode = found.submission?.isExistingRoad ? 'existing' : 'new';
  showExistingPicker = false;
  currentSession = normalizeSubmission({
    ...found.submission,
  });
  currentSession.isEditingSavedEntry = true;
  currentSession.sidesAnswered = true;
  hideSubmitFeedbackCard();
  appMode = 'audit';
  currentView = 'audit';
  syncModeAndViewVisibility();
  renderFieldAuditView();
  showBanner(`Loaded ${submissionId} (${currentSession.roadName || 'Road'}) for editing.`, 'info', 3500);
  setTimeout(() => {
    if (leafletMapInstance) {
      try { leafletMapInstance.invalidateSize(); } catch (_) {}
    }
  }, 50);
}

function renderEditingSiblings() {
  const wrapEl = byId('editing-entry-siblings');
  const listEl = byId('editing-entry-siblings-list');
  if (!wrapEl || !listEl) return;
  const roadId = Number(currentSession?.roadId);
  if (!currentSession?.isEditingSavedEntry || !Number.isFinite(roadId)) {
    wrapEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }
  const entries = loadSavedSubmissions()
    .map(item => item.submission)
    .filter(sub => sub && Number(sub.roadId) === roadId)
    .sort((a, b) => String(b.auditDate || '').localeCompare(String(a.auditDate || '')));
  if (entries.length < 2) {
    wrapEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }
  wrapEl.classList.remove('hidden');
  listEl.innerHTML = entries.map(sub => {
    const id = String(sub.submissionId || '');
    const isCurrent = id === currentSession.submissionId;
    const slotLabel = TIMING_SLOTS.find(sl => sl.id === sub.timingSlot)?.label || sub.timingSlot || '';
    const text = `${id} · ${sub.auditDate || ''} · ${slotLabel} · ${getEffectiveReviewerName(sub.reviewerName)}`;
    return isCurrent
      ? `<span aria-current="true" class="px-2.5 py-1 rounded-lg bg-audit-ink text-audit-accent text-[11px] font-bold tabular-nums">${escapeHtml(text)} (editing)</span>`
      : `<button type="button" onclick="guardLeaveAuditForm(() => loadSavedRoadForEditing('${escapeAttr(id)}'))" class="px-2.5 py-1 rounded-lg bg-white border border-audit-line text-audit-ink text-[11px] font-semibold tabular-nums hover:bg-gray-50 transition">${escapeHtml(text)}</button>`;
  }).join('');
}

function cancelEditingSavedEntry() {
  waypointPlacementPaused = false;
  currentSession = createBlankSession();
  roadSourceMode = 'new';
  showExistingPicker = false;
  switchView('saved');
}

async function deleteSavedRoad(submissionId) {
  const session = await verifyAdminSession('delete saved submissions');
  if (!session) return;

  const confirmed = await requestUserConfirmation(
    'Delete Submission',
    `Delete submission ${submissionId}? This cannot be undone.`
  );
  if (!confirmed) return;

  const cloudRes = await deleteSubmissionFromSupabase(submissionId);
  if (!cloudRes.ok && isSupabaseReady()) {
    showBanner(cloudRes.detail || 'Could not delete entry from Supabase.', 'warn');
    return;
  }

  expandedSubmissionIds.delete(String(submissionId));
  const next = loadSavedSubmissions().filter(item => item.submission?.submissionId !== submissionId);
  writeSavedSubmissions(next);
  allSegments = rebuildSegmentsFromSubmissions(next);
  persistSegmentsToStorage(allSegments);
  applyFiltersAndRender();
  renderSavedRoadsView();
  if (currentView === 'analytics') renderAnalyticsView(); else if (currentView === 'leaderboard') renderLeaderboardView();
  showBanner(`Deleted ${submissionId}.`, 'info', 3000);
}

function exportSavedJson() {
  const saved = loadSavedSubmissions();
  const payload = saved.map(item => ({
    submissionId: item.submission.submissionId,
    roadId: item.submission.roadId ?? null,
    savedAt: item.savedAt,
    weightedScore: computeSubmissionWeightedScore(item.submission),
    submission: item.submission
  }));
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mumbai-walking-audit-${getTodayIsoDate()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportSavedCsv() {
  const saved = loadSavedSubmissions();
  const headers = [
    'review_id', 'road_id', 'saved_at', 'road_name', 'locality', 'zoning', 'density', 'audit_date',
    'timing_slot', 'reviewer_name', 'route_length_m', 'weighted_score',
    ...PARAMETERS.flatMap(p => [`${p.id}_score`, `${p.id}_note`])
  ];
  const escapeCsv = val => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const rows = saved.map(item => {
    const s = item.submission || {};
    const pts = normalizePathCoords(s.pathCoords, s.startCoord, s.stopCoord);
    const len = computePathLengthMeters(pts);
    const wScore = computeSubmissionWeightedScore(s);
    return [
      s.submissionId, s.roadId ?? '', item.savedAt, s.roadName, s.locality,
      normalizeZoningValue(s.zoning), normalizeDensityValue(s.density),
      s.auditDate, s.timingSlot, getEffectiveReviewerName(s.reviewerName),
      len ?? '', hasRecordedScore(wScore) ? Number(wScore).toFixed(1) : '',
      ...PARAMETERS.flatMap(p => [hasRecordedScore(s.scores?.[p.id]) ? s.scores[p.id] : '', s.notes?.[p.id] || ''])
    ].map(escapeCsv).join(',');
  });
  const blob = new Blob([[headers.map(escapeCsv).join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mumbai-walking-audit-${getTodayIsoDate()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// =======================================================================
// 14. MOBILE PULL-TO-RELOAD GESTURE & BOOTSTRAP
// =======================================================================

function initMobilePullToReload() {
  try {
    const indicator = byId('mobile-ptr-indicator');
    const spinner = byId('mobile-ptr-spinner');
    const label = byId('mobile-ptr-label');
    if (!indicator || !spinner || !label) return;

    const PULL_THRESHOLD = 76;
    let startY = 0;
    let tracking = false;
    let pullDistance = 0;
    let isRefreshing = false;

    const isAtTop = () => {
      const scrollTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
      return scrollTop <= 2;
    };

    const setPullVisual = (dist, ready) => {
      if (dist <= 0) {
        indicator.style.transform = 'translate(-50%, -4rem)';
        return;
      }
      const clamped = Math.min(dist, 96);
      indicator.style.transform = `translate(-50%, ${Math.round(clamped * 0.65 - 12)}px)`;
      label.textContent = ready ? 'Release to reload' : 'Pull down to reload';
    };

    // Pulling on the map pans it; it must not reload. Same for anything inside a panel that has
    // been scrolled down (pulling there scrolls the panel back up).
    const startsOutsideUi = target => {
      const el = target && target.nodeType === 1 ? target : target && target.parentElement;
      if (!el || !el.closest) return false;
      if (el.closest('.leaflet-container, #road-audit-map, #audit-map, canvas, [data-no-ptr]')) return true;
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollTop > 0) return true;
      }
      return false;
    };

    document.addEventListener('touchstart', e => {
      if (isRefreshing || !e.touches || e.touches.length !== 1) return;
      if (!isAtTop()) return;
      if (startsOutsideUi(e.target)) { tracking = false; return; }
      startY = e.touches[0].clientY;
      pullDistance = 0;
      tracking = true;
    }, { passive: true });

    document.addEventListener('touchmove', e => {
      if (!tracking || isRefreshing || !e.touches || e.touches.length !== 1) return;
      if (!isAtTop()) {
        tracking = false;
        setPullVisual(0, false);
        return;
      }
      const deltaY = e.touches[0].clientY - startY;
      if (deltaY > 6) {
        pullDistance = deltaY;
        setPullVisual(pullDistance, pullDistance >= PULL_THRESHOLD);
      }
    }, { passive: true });

    const finishTouch = async () => {
      if (!tracking) return;
      tracking = false;
      if (pullDistance >= PULL_THRESHOLD && !isRefreshing) {
        isRefreshing = true;
        spinner.classList.add('ptr-spinning');
        label.textContent = 'Reloading...';
        indicator.style.transform = 'translate(-50%, 10px)';
        try {
          await verifyActiveAuthSession();
          await refreshFromCloud(true);
        } finally {
          setTimeout(() => {
            spinner.classList.remove('ptr-spinning');
            isRefreshing = false;
            pullDistance = 0;
            setPullVisual(0, false);
          }, 350);
        }
      } else {
        pullDistance = 0;
        setPullVisual(0, false);
      }
    };

    document.addEventListener('touchend', finishTouch, { passive: true });
    document.addEventListener('touchcancel', finishTouch, { passive: true });
  } catch (err) {
    console.warn('initMobilePullToReload guard:', err);
  }
}

function initApp() {
  try {
    const wpLogoSrc = byId('walking-project-logo')?.src;
    if (wpLogoSrc) document.querySelectorAll('img[data-wp-logo]').forEach(img => { img.src = wpLogoSrc; });
    populateWeightsModalBreakdown();
    renderScoreDemo();
    setTimeout(maybeShowWelcome, 600);
    updateSupabaseStatusDisplay('checking');

    // Start strictly empty until live Supabase sync completes
    allSegments = [];
    filteredSegments = [];
    selectedSegmentId = null;
    writeSavedSubmissions([]);
    persistSegmentsToStorage([]);
    updateSavedCountBadge();

    initDashboardMap();
    applySegmentListCollapsed();
    updateInspectorVisibility();
    syncExportDataPanelState();
    initMobilePullToReload();

    appMode = 'dashboard';
    currentView = 'audit';
    syncModeAndViewVisibility();

    currentSession = createBlankSession();
    renderFieldAuditView();
    renderSavedRoadsView();
    renderAuthUiState();
    applyFiltersAndRender();

    if (isSupabaseReady()) {
      supabaseClient.auth.onAuthStateChange((event, session) => {
        const prevUser = currentUserId();
        currentAuthSession = session || null;
        if (!session) {
          currentUserProfile = null;
          profileLoadState = 'idle';
          adminUsersState = 'idle';
          adminUsersCache = [];
        }
        if (event === 'PASSWORD_RECOVERY') {
          passwordRecoveryMode = true;
          setTimeout(() => switchView('account'), 0);
        }
        // Supabase advises not to await other Supabase calls inside this callback, so defer the profile load.
        setTimeout(async () => {
          if (session && (prevUser !== currentUserId() || !currentUserProfile)) {
            await loadCurrentUserProfile();
            adminUsersState = 'idle';
          }
          if (session) applyAccountLang(); else lastAppliedLangUser = null;
          renderAccountDrawer();
          loadStaffQueues();
          renderAuthUiState();
          renderRateSigninBanner();
          if (event === 'SIGNED_IN' && prevUser !== currentUserId() && /access_token|code=/.test(window.location.href)) {
            // Arrived from an email confirmation link: tidy the URL and say hello.
            pendingConfirmEmail = '';
            try { history.replaceState(null, '', getAuthRedirectUrl()); } catch (_) {}
            showBanner(`Email confirmed. Welcome, ${currentUserDisplayName()}! Your ratings will now count toward your dashboard.`, 'success', 7000);
            if (appMode === 'dashboard') showToast(`Signed in as ${currentUserDisplayName()}.`, 'success');
            else renderFieldAuditView();
          }
        }, 0);
      });
      // Audits are public, so load them at once; the sign-in check runs alongside.
      refreshFromCloud(false);
      verifyActiveAuthSession();
    } else {
      refreshFromCloud(false); // shows "could not load" with a Try again button
    }

    // Safety net: never leave the loading spinners running indefinitely
    setTimeout(() => {
      if (isInitialDataLoading) {
        markDataLoaded(true, 'Loading is taking much longer than usual. Check your connection and try again.');
        applyFiltersAndRender();
        if (currentView === 'saved') renderSavedRoadsView();
        if (currentView === 'analytics') renderAnalyticsView(); else if (currentView === 'leaderboard') renderLeaderboardView();
        if (currentView === 'account') renderAccountView();
      }
    }, DATA_LOAD_TIMEOUT_MS + 5000);
  } catch (err) {
    surfaceRuntimeError('Application Initialization', err);
  }
}

window.addEventListener('DOMContentLoaded', initApp);

// =======================================================================
// JUNCTIONS: rating how safe it is to cross where roads meet
// Stored apart from street ratings (Supabase table junction_audits), so the street maths
// (road parts, trends, leaderboard) never mixes the two.
// =======================================================================
const JUNCTION_UNSIGNALISED = ['none', 'roundabout', 'police'];
// Questions shown depend on how the junction is controlled (forTypes). A question with parts
// scores the average of its parts; a part answered "can't tell" or "not needed" is left out.
const JUNCTION_PARAMETERS = [
  { id: 'j_corners', group: 'corner', name: 'Obstructions at corners', weight: 10,
    hint: 'What blocks the way between the footpath and the crossings, and at how many corners?',
    parts: [
      { id: 'spread', label: 'How many corners are obstructed?', sub: 'Count the corners where something blocks the way to the crossing.', options: [
        { id: 'o1', score: 100, title: 'None: all corners clear', criteria: 'Nothing blocks the way at any corner.' },
        { id: 'o2', score: 60, title: '1 or 2 corners', criteria: 'Something blocks the way at one or two corners.' },
        { id: 'o3', score: 25, title: 'Most corners', criteria: 'Something blocks the way at most corners.' },
        { id: 'o0', score: 0, title: 'Every corner', criteria: 'Something blocks the way at every corner; people walk in the road to get past.' } ] }
    ] },
  { id: 'j_waiting', group: 'waiting', name: 'Waiting space at kerbs', weight: 7,
    hint: 'Leaving aside obstructions (rated above), is the corner itself big enough for everyone waiting to cross, even at the busiest time?',
    levels: [
      { score: 100, title: 'Room for a crowd', criteria: 'Plenty of space to wait on every corner, even at peak times.' },
      { score: 70, title: 'Enough, crowded at peak', criteria: 'Fine most of the time; at peak times people bunch up at the edge.' },
      { score: 35, title: 'Small: people spill onto the road', criteria: 'The corners are too small, so people wait in the carriageway.' },
      { score: 0, title: 'No space: you wait in the road', criteria: 'The footpath at the corners is too narrow to stand on, or missing.' }
    ] },
  { id: 'j_visibility', group: 'waiting', name: 'Blind spots and sightlines', weight: 10,
    hint: 'Standing at the kerb, can you see vehicles coming in time, and can drivers see you, even a small child?',
    levels: [
      { score: 100, title: 'You see them, they see you', criteria: 'From the kerb you can see vehicles coming from every direction well before they reach you, and drivers can see you.' },
      { score: 70, title: 'One blind spot', criteria: 'Mostly clear, but at one corner a bus stop, tree, hoarding or parked car hides traffic until it is close.' },
      { score: 35, title: 'You have to lean out to look', criteria: 'Parked vehicles, kiosks, foliage or hoardings block the view: you step into the road just to see, and a child would be hidden.' },
      { score: 0, title: 'You step out blind', criteria: 'You cannot see oncoming traffic until you are already in the road.' }
    ] },
  { id: 'j_markings', group: 'crossing', name: 'Road markings and desire lines', weight: 13,
    hint: 'Are the crossings clearly marked, and are they where people actually want to walk?',
    explain: 'A desire line is the path people naturally want to take: the shortest, most direct way across. You can spot it by watching where people actually cross, worn tracks, gaps cut in railings, or a crowd crossing away from the zebra. When crossings sit off the desire line, many people skip the detour and cross through traffic, and a zebra set back from the corner is often where vehicles stop.',
    parts: [
      { id: 'zebra', label: 'Zebra crossings', sub: 'Is there a clear, high-contrast zebra on each road that meets here?', options: [
        { id: 'z1', score: 100, title: 'Clear zebra on every arm', criteria: 'Fresh, bright markings on every road that meets here.' },
        { id: 'z2', score: 70, title: 'On most arms', criteria: 'One arm is missing a crossing, or one is badly worn.' },
        { id: 'z4', score: 70, title: 'Unmarked, but quiet and slow', criteria: 'No markings, but a quiet neighbourhood junction: light traffic and speed breakers keep vehicles slow, so crossing is easy.' },
        { id: 'z3', score: 35, title: 'One or two, or faded', criteria: 'Only one or two crossings, or the markings have faded away.' },
        { id: 'z0', score: 0, title: 'None', criteria: 'No marked crossings: people cross wherever they can.' } ] },
      { id: 'desire', label: 'Desire line vs where people actually cross', sub: 'Are the crossings on the desire lines people take?', options: [
        { id: 'e1', score: 100, title: 'Crossings are on the desire lines', criteria: 'Crossings sit where people want to cross; nobody needs a detour.' },
        { id: 'e2', score: 70, title: 'Small detour', criteria: 'A short detour (under about 30 m) to reach a crossing; most people still use it.' },
        { id: 'e3', score: 35, title: 'Long detour, many cross randomly', criteria: 'The zebra is set back from the corner, so many people cross directly through traffic instead.' },
        { id: 'e0', score: 0, title: 'Footbridge or subway only', criteria: 'No street-level crossing on the desire line; a footbridge or subway forces a long detour.' } ] }
    ] },
  { id: 'j_distance', group: 'crossing', name: 'Crossing distance and refuge islands', weight: 11,
    hint: 'How far do you cross in one go, and is there a safe place to wait in the middle?',
    parts: [
      { id: 'lanes', label: 'Distance in one go', sub: 'What is the widest stretch you cross without a place to stop?', options: [
        { id: 'd1', score: 100, title: 'Two lanes or less', criteria: 'Short crossings everywhere.' },
        { id: 'd2', score: 70, title: 'Three or four lanes', criteria: 'A medium crossing on at least one arm.' },
        { id: 'd3', score: 35, title: 'Five or six lanes', criteria: 'A long crossing; slower walkers are exposed for a long time.' },
        { id: 'd0', score: 0, title: 'More than six lanes', criteria: 'A very long crossing in one go.' } ] },
      { id: 'refuge', label: 'Refuge islands', showIf: ans => !!ans.lanes && ans.lanes !== 'd1', sub: 'On the wide crossings, is there a safe place in the middle to wait, protected from turning and U-turning vehicles?', options: [
        { id: 'f1', score: 100, title: 'Wide refuges, clear to wait on', criteria: 'Big enough for a group or a pram, with a raised kerb or nose that turning and U-turning vehicles cannot cut through.' },
        { id: 'f2', score: 60, title: 'Refuges, but small or partly blocked', criteria: 'Too narrow for a pram or a group, or partly blocked by poles or signs.' },
        { id: 'f4', score: 40, title: 'Informal refuge, open to U-turns', criteria: 'People wait in a divider gap, a painted median or at the end of the divider, but vehicles U-turn or turn through that spot, so it is not protected.' },
        { id: 'f3', score: 25, title: 'Planted, fenced or taken over', criteria: 'The median is landscaped, railed off, or used for parking, vendors or poles, so you cannot wait on it.' },
        { id: 'f0', score: 0, title: 'No refuge on wide crossings', criteria: 'Nowhere to stop in the middle of a wide road.' },
        { id: 'fna', score: null, title: 'Not needed: short crossings only', criteria: 'No crossing is wide enough to need a refuge. Left out of the score.' } ] }
] },
  { id: 'j_signal', group: 'crossing', forTypes: ['signal'], name: 'Signals for people on foot', weight: 15,
    hint: 'How the signals work for someone crossing: the wait and the time to cross. If vehicles eat into the walk time, tick it under "Anything else you saw?".',
    parts: [
      { id: 'wait', label: 'Waiting time', sub: 'How long do you wait at the red man before you can walk?', options: [
        { id: 'w1', score: 100, title: 'Under 30 seconds', criteria: 'The walk signal comes round quickly.' },
        { id: 'w2', score: 75, title: '30 to 60 seconds', criteria: 'A short wait.' },
        { id: 'w3', score: 40, title: '60 to 90 seconds', criteria: 'A long wait; some people give up and cross anyway.' },
        { id: 'w4', score: 15, title: 'Over 90 seconds', criteria: 'A very long wait; many people cross against the signal.' },
        { id: 'w0', score: 0, title: 'No walk signal at all', criteria: 'The lights are only for vehicles; you cross between moving vehicles.' } ] },
      { id: 'green', label: 'Time to cross', sub: 'Is the walk time long enough to get all the way across?', options: [
        { id: 'g1', score: 100, title: 'Enough even for slow walkers', criteria: 'Older people, children and wheelchair users can finish crossing; a countdown helps.' },
        { id: 'g2', score: 60, title: 'Just enough if you walk briskly', criteria: 'A slower walker is caught in the road when the signal changes.' },
        { id: 'g3', score: 25, title: "Too short: you're caught mid-road", criteria: 'Even a brisk walker cannot finish crossing in one go.' },
        { id: 'g0', score: 0, title: 'No walk phase', criteria: 'People get no time of their own to cross.' } ] }
] },
  { id: 'j_calming', group: 'crossing', forTypes: JUNCTION_UNSIGNALISED, name: 'Vehicles slowing for people on foot', weight: 15,
    hint: 'With no walk signal, do vehicles slow down enough for people to cross, and should the junction have signals?',
    parts: [
      { id: 'yield', label: 'Do vehicles slow down?', sub: 'Watch a few people cross: do vehicles slow and let them through, with or without a warden?', options: [
        { id: 'y1', score: 100, title: 'Vehicles slow and let people cross', criteria: 'Drivers slow down and give way; crossing feels calm.' },
        { id: 'y2', score: 60, title: 'Some slow down; gaps come quickly', criteria: 'You wait a little, then a gap or a driver lets you through.' },
        { id: 'y3', score: 25, title: 'Rarely slow; you wait for a gap', criteria: 'Long waits for a gap; you have to judge fast traffic.' },
        { id: 'y0', score: 0, title: 'Fast, continuous traffic', criteria: 'Vehicles never slow; you dodge them to cross.' } ] },
      { id: 'calm', label: 'Traffic calming', sub: 'Is anything built in to slow vehicles at the crossings?', options: [
        { id: 'c1', score: 100, title: 'Raised crossing or speed table', criteria: 'The crossing is raised to footpath height, so vehicles must slow down.' },
        { id: 'c2', score: 70, title: 'Speed humps or rumble strips', criteria: 'Humps or rumble strips just before the crossings.' },
        { id: 'c3', score: 40, title: 'Narrowed lanes or kerb build-outs only', criteria: 'The road narrows at the crossing, but nothing else slows vehicles.' },
        { id: 'c0', score: 0, title: 'Nothing slows vehicles', criteria: 'No calming at all.' } ] },
      { id: 'needs', label: 'Does it need signals?', sub: 'Given its lanes, traffic and how many people cross, does it need signals?', options: [
        { id: 'n1', score: 100, title: 'No: small or quiet enough without', criteria: 'People cross safely without signals.' },
        { id: 'n2', score: 40, title: 'At busy times', criteria: 'Fine most of the day, but at peak hours it needs signals or a warden.' },
        { id: 'n0', score: 0, title: 'Yes: too big or busy without signals', criteria: 'Too many lanes or too much traffic to cross safely without signals.' },
        { id: 'nna', score: null, title: "Can't tell", criteria: 'Left out of the score.' } ] }
    ] },
  { id: 'j_turning', group: 'crossing', name: 'Corners and turning speed', weight: 13,
    hint: 'How big are the kerb curves at the corners? Wide corners make crossings long and angled off the desire line, and let turning vehicles cut across fast.',
    levels: [
      { score: 100, title: 'Tight corners, slow turns', criteria: 'Crossings are short and straight across; vehicles turn slowly and give way.' },
      { score: 65, title: 'Rounded corners, mostly slow', criteria: 'The curve adds a few steps to each crossing; one corner lets vehicles turn quickly.' },
      { score: 30, title: 'Wide, sweeping corners, fast turns', criteria: 'Crossings are long and angled away from the desire line; vehicles turn fast across people crossing.' },
      { score: 0, title: 'Free left slip lanes or huge corners', criteria: 'High-speed slip lanes, or corners so wide there is no sensible place to cross.' }
    ] },
  { id: 'j_access', group: 'overall', name: 'Accessibility', weight: 10, checklist: true,
    hint: 'Can someone in a wheelchair, with a pram or a walking aid, or with low vision, use this junction? Tick every feature that is there; the score is the share of them present.',
    items: [
      { id: 'ramps', label: 'Flush kerb ramps at every crossing', showIf: rec => rec.footpaths !== 'none' },
      { id: 'aligned', label: 'Ramps line up with the crossings', showIf: rec => rec.footpaths !== 'none' },
      { id: 'tactile', label: 'Tactile paving at kerb edges and ramps' },
      { id: 'smooth', label: 'Crossings smooth enough for a wheelchair (no potholes, gaps or lips)' },
      { id: 'refuge', label: 'Refuges you can roll onto (level or ramped)', showIf: rec => ['f1', 'f2', 'f4'].includes(rec.parts?.j_distance?.refuge) },
      { id: 'button', label: 'Push button within reach', showIf: rec => rec.junctionType === 'signal' },
      { id: 'sound', label: 'Beeping or talking signal', showIf: rec => rec.junctionType === 'signal' },
      { id: 'countdown', label: 'Countdown showing the time left to cross', showIf: rec => rec.junctionType === 'signal' }
    ] },
  { id: 'j_lighting', group: 'overall', name: 'Lighting at night', weight: 6, slots: ['evening', 'night'],
    hint: 'Are the crossings, corners, ramps and refuges lit evenly after dark, not just the middle of the road?',
    levels: [
      { score: 100, title: 'Well lit', criteria: 'Crossings, corners, ramps and refuges are brightly and evenly lit, without glare.' },
      { score: 70, title: 'Mostly lit', criteria: 'Mostly lit, with a darker corner or crossing.' },
      { score: 35, title: 'Patchy', criteria: 'Only the road is lit; several crossings or corners are dark.' },
      { score: 0, title: 'Dark', criteria: 'Little or no lighting at the crossings.' },
      { score: null, title: "Can't tell (visited in daylight)", criteria: 'Left out of the score.' }
    ] },
  { id: 'j_surface', group: 'overall', name: 'Surface and drainage', weight: 5, seasons: ['monsoon'],
    hint: 'Monsoon only. Is the surface of the crossings, ramps and corners even and non-slip, and does water drain away when it rains?',
    levels: [
      { score: 100, title: 'Even and drains well', criteria: 'Smooth, non-slip surface; no standing water after rain.' },
      { score: 65, title: 'Some cracks or a puddle', criteria: 'Minor cracks, or a puddle in one spot after rain.' },
      { score: 30, title: 'Potholes or water on the crossings', criteria: 'Potholes, broken slabs or loose gravel, or water pools across ramps and crossings.' },
      { score: 0, title: 'Broken and flooded', criteria: 'Badly broken surface, and the crossings flood when it rains.' }
    ] }
];
// Things worth recording that are not scored (shown on the map, in reviews and analysis)
const JUNCTION_ISSUES = [
  { id: 'zebra_blocked', label: 'Vehicles stop on the zebra crossing' },
  { id: 'red_light', label: 'Vehicles jump the red light' },
  { id: 'walk_eaten', label: 'Vehicles eat into the walk time', forTypes: ['signal'] },
  { id: 'no_shade', label: 'No shade where people wait' }
];
const JUNCTION_WEIGHT_TOTAL = JUNCTION_PARAMETERS.filter(p => !p.forTypes || p.forTypes.includes('signal')).reduce((a, p) => a + p.weight, 0);
// Which questions apply to a rating, by how the junction is controlled
// A question applies by junction type (signal questions) and by season (Surface and drainage: monsoon only)
function jnApplies(pm, rec) {
  if (pm.forTypes && !pm.forTypes.includes(rec?.junctionType)) return false;
  if (pm.needsFootpaths && rec?.footpaths === 'none') return false;   // guard rails need a kerb
  if (pm.seasons && !pm.seasons.includes(seasonOf(rec?.auditDate))) return false;
  if (pm.slots && rec?.timingSlot && !pm.slots.includes(rec.timingSlot)) return false;   // shade by day, lighting after dark
  return true;
}
// Drop answers to questions that no longer apply (type or date changed)
function jnPruneAnswers(s) {
  JUNCTION_PARAMETERS.forEach(pm => {
    if (!jnApplies(pm, s)) { delete s.scores[pm.id]; delete s.answered[pm.id]; if (s.parts) delete s.parts[pm.id]; return; }
    if (pm.parts && s.parts?.[pm.id]) {   // a part may have appeared or gone (footpaths changed)
      pm.parts.forEach(pt => { const o = pt.options.find(x => x.id === s.parts[pm.id][pt.id]); if (o && o.showIf && !o.showIf(s)) delete s.parts[pm.id][pt.id]; });
      const sc = jnPartsScore(pm, s.parts[pm.id], s);
      if (sc !== undefined) { s.scores[pm.id] = sc; s.answered[pm.id] = true; } else { delete s.scores[pm.id]; delete s.answered[pm.id]; }
    }
  });
  if (s.footpaths === 'none') { s.scores.j_waiting = 0; s.answered.j_waiting = true; }
  if (s.answered.j_access) s.scores.j_access = jnAccessScore(s);
}
function jnParamsFor(rec) { return JUNCTION_PARAMETERS.filter(pm => jnApplies(pm, rec)); }
// Score of a question with parts: average of the parts answered with a score; undefined until all parts are answered
function jnPartShown(pt, ans, rec) { return !pt.showIf || pt.showIf(ans || {}, rec || {}); }
function jnPartsScore(pm, ans, rec) {
  if (!pm.parts) return undefined;
  const vals = [];
  for (const pt of pm.parts) {
    if (!jnPartShown(pt, ans, rec)) continue;  // e.g. no refuge question for a two-lane crossing
    const o = pt.options.find(x => x.id === ans?.[pt.id]);
    if (!o) return undefined;
    if (o.score !== null) vals.push(o.score);
  }
  return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
}
// The chosen answer as text, for reviews, the inspector and reports
function jnAnswerText(pm, rec) {
  if (pm.checklist) {
    const shown = jnAccessShown(rec), have = rec?.accessItems || [];
    const yes = shown.filter(it => have.includes(it.id)).map(it => it.label), no = shown.filter(it => !have.includes(it.id)).map(it => it.label);
    return [yes.length ? `Present: ${yes.join(', ')}` : '', no.length ? `Missing: ${no.join(', ')}` : ''].filter(Boolean).join(' | ');
  }
  if (pm.id === 'j_corners' && (rec?.cornerItems || []).length) {
    const items = rec.cornerItems.map(id => (JUNCTION_CORNER_ITEMS.find(o => o.id === id) || {}).label).filter(Boolean).join(', ');
    const rest = jnAnswerTextBase(pm, rec);
    return rest ? `Obstructions: ${items} | ${rest}` : `Obstructions: ${items}`;
  }
  return jnAnswerTextBase(pm, rec);
}
function jnAnswerTextBase(pm, rec) {
  if (pm.id === 'j_waiting' && rec?.footpaths === 'none') return JN_NO_FOOTPATH_WAIT;
  if (pm.parts) {
    const ans = rec?.parts?.[pm.id];
    const bits = pm.parts.filter(pt => jnPartShown(pt, ans, rec)).map(pt => { const o = pt.options.find(x => x.id === ans?.[pt.id]); return o ? `${pt.label.replace(/\?$/, '')}: ${o.title}` : null; }).filter(Boolean);
    if (pm.id === 'j_signal' && rec?.timing) {
      if (hasRecordedScore(rec.timing.waitSec)) bits.push(`Measured wait: ${rec.timing.waitSec} s`);
      if (hasRecordedScore(rec.timing.greenSec)) bits.push(`Measured walk time: ${rec.timing.greenSec} s`);
    }
    return bits.join(' | ');
  }
  const v = rec?.scores?.[pm.id];
  const lv = (pm.levels || []).find(l => l.score === (v === undefined ? undefined : v));
  return lv ? lv.title : '';
}
// Columns in junction_audits: one per question and one per part (supabase-scores.sql)
const JN_COL = id => id.replace(/^j_/, '');
function jnScoreColumns(rec) {
  const out = { junction_type: rec?.junctionType || null, arms: rec?.arms || null, footpaths: rec?.footpaths || null, viaduct: rec?.viaduct || null, corner_items: Array.isArray(rec?.cornerItems) && rec.cornerItems.length ? rec.cornerItems : null, access_items: Array.isArray(rec?.accessItems) && rec.accessItems.length ? rec.accessItems : null, locality: String(rec?.locality || '').trim() || null };
  JUNCTION_PARAMETERS.forEach(pm => {
    const v = rec?.scores?.[pm.id];
    out[`score_${JN_COL(pm.id)}`] = jnApplies(pm, rec) && hasRecordedScore(v) ? Number(v) : null;
    (pm.parts || []).forEach(pt => {
      const o = jnApplies(pm, rec) && jnPartShown(pt, rec?.parts?.[pm.id], rec) ? pt.options.find(x => x.id === rec?.parts?.[pm.id]?.[pt.id]) : null;
      out[`${JN_COL(pm.id)}_${pt.id}`] = o && o.score !== null ? o.score : null;
    });
  });
  const sig = rec?.junctionType === 'signal' && rec?.timing ? rec.timing : {};
  out.wait_seconds = hasRecordedScore(sig.waitSec) ? Number(sig.waitSec) : null;
  out.walk_seconds = hasRecordedScore(sig.greenSec) ? Number(sig.greenSec) : null;
  return out;
}
// Every part score on its own, for audit_json.subScores
function jnSubScores(rec) {
  const out = {};
  JUNCTION_PARAMETERS.forEach(pm => {
    if (!pm.parts || !jnApplies(pm, rec)) return;
    pm.parts.forEach(pt => { const o = jnPartShown(pt, rec?.parts?.[pm.id], rec) ? pt.options.find(x => x.id === rec?.parts?.[pm.id]?.[pt.id]) : null; out[`${pm.id}_${pt.id}`] = o ? o.score : null; });
  });
  if (rec?.junctionType === 'signal' && rec?.timing) { out.j_signal_wait_seconds = rec.timing.waitSec ?? null; out.j_signal_walk_seconds = rec.timing.greenSec ?? null; }
  return out;
}

const JUNCTION_TYPES = [
  { id: 'signal', label: 'Traffic signals' },
  { id: 'none', label: 'No signals' },
  { id: 'roundabout', label: 'Roundabout or rotary' },
  { id: 'police', label: 'Traffic police' }
];
// Asked first: are there footpaths at the corners? With none, kerb ramps and guard rails don't apply,
// and the waiting space is the road itself (scored 0)
const JUNCTION_FOOTPATHS = [
  { id: 'all', label: 'Yes, on every corner' },
  { id: 'some', label: 'On some corners' },
  { id: 'none', label: 'No footpaths' }
];
// What can block the corners (ticked in "In the way at the corners"; recorded, the corner count is scored)
const JUNCTION_CORNER_ITEMS = [
  { id: 'vendors', label: 'Vendors or stalls' },
  { id: 'stands', label: 'Auto or taxi stands' },
  { id: 'parking', label: 'Car or two-wheeler parking' },
  { id: 'poles', label: 'Poles or junction boxes' },
  { id: 'bollards', label: 'Bollards' },
  { id: 'debris', label: 'Debris or deliveries' },
  { id: 'rails', label: 'Guard rails with no opening at the crossing' }
];
// Obstructions at corners is done when the corners are clear ("None of these" or "None: all corners clear"),
// or when something is ticked and the number of corners is chosen
function jnRefreshCorners(s) {
  const spread = s.parts?.j_corners?.spread;
  const ok = spread === 'o1' || (spread && (s.cornerItems || []).length > 0);
  const pm = JUNCTION_PARAMETERS.find(p => p.id === 'j_corners');
  if (ok) { s.scores.j_corners = jnPartsScore(pm, s.parts.j_corners, s); s.answered.j_corners = true; }
  else { delete s.scores.j_corners; delete s.answered.j_corners; jnExpanded.add('j_corners'); }
  return ok;
}
function jnToggleCornerItem(id) {
  const s = junctionSession; if (!s) return;
  s.parts = s.parts || {};
  if (id === 'none') {
    s.cornerItems = [];
    s.parts.j_corners = { ...(s.parts.j_corners || {}), spread: 'o1' };   // nothing obstructs: all corners clear
    jnRefreshCorners(s); jnExpanded.delete('j_corners');
    jnMarkDirty(); renderJunctionForm();
    return;
  }
  const set = new Set(s.cornerItems || []);
  if (set.has(id)) set.delete(id); else set.add(id);
  s.cornerItems = JUNCTION_CORNER_ITEMS.map(o => o.id).filter(x => set.has(x));
  // ticking an obstruction contradicts "all corners clear", so that answer is cleared
  if (s.cornerItems.length && s.parts.j_corners?.spread === 'o1') delete s.parts.j_corners.spread;
  jnRefreshCorners(s);
  jnMarkDirty();
  renderJunctionForm();
}
// Accessibility: a checklist; the score is the share of the features that apply which are present
const JN_ACCESS = { get items() { return (JUNCTION_PARAMETERS.find(p => p.id === 'j_access') || { items: [] }).items; } };
function jnAccessShown(rec) { return JN_ACCESS.items.filter(it => !it.showIf || it.showIf(rec || {})); }
function jnAccessScore(rec) {
  const shown = jnAccessShown(rec);
  if (!shown.length) return null;
  const have = shown.filter(it => (rec.accessItems || []).includes(it.id)).length;
  return Math.round((have / shown.length) * 100);
}
function jnToggleAccess(id) {
  const s = junctionSession; if (!s) return;
  const set = new Set(s.accessItems || []);
  if (set.has(id)) set.delete(id); else set.add(id);
  s.accessItems = JN_ACCESS.items.map(o => o.id).filter(x => set.has(x));
  s.answered.j_access = true; s.scores.j_access = jnAccessScore(s);
  jnExpanded.add('j_access');           // stays open while ticking; "Done" closes it
  jnMarkDirty(); renderJunctionForm();
}
function jnAccessDone(noneThere) {
  const s = junctionSession; if (!s) return;
  if (noneThere) s.accessItems = [];
  s.answered.j_access = true; s.scores.j_access = jnAccessScore(s);
  jnExpanded.delete('j_access');
  jnMarkDirty(); renderJunctionForm();
}
function jnAccessHtml(s) {
  const shown = jnAccessShown(s), have = s.accessItems || [];
  const noneOn = Boolean(s.answered.j_access) && !have.some(id => shown.some(it => it.id === id));
  const noneBtn = `<button type="button" role="checkbox" aria-checked="${noneOn}" onclick="jnAccessDone(true)" class="flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold border text-left transition ${noneOn ? 'bg-rose-100 border-rose-400 text-rose-800' : 'bg-white border-rose-300 text-rose-700 hover:bg-rose-50'}">
        <span class="w-4 h-4 shrink-0 rounded border-2 ${noneOn ? 'border-rose-500 text-rose-700' : 'border-rose-400'} inline-flex items-center justify-center text-[10px]" aria-hidden="true">${noneOn ? '✓' : ''}</span>None of these</button>`;
  return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${shown.map(it => { const on = have.includes(it.id);
      return `<button type="button" role="checkbox" aria-checked="${on}" onclick="jnToggleAccess('${it.id}')" class="flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-semibold border text-left transition ${on ? 'bg-emerald-50 border-emerald-600 text-emerald-900' : 'bg-white border-gray-300 text-audit-ink hover:bg-gray-50'}">
        <span class="w-4 h-4 shrink-0 rounded border-2 ${on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-gray-400'} inline-flex items-center justify-center text-[10px]" aria-hidden="true">${on ? '✓' : ''}</span>${escapeHtml(it.label)}</button>`; }).join('')}${noneBtn}</div>
    <div class="flex flex-wrap items-center justify-between gap-2 mt-3">
      <span class="text-xs text-audit-muted"><span>${have.filter(id => shown.some(it => it.id === id)).length} of ${shown.length} present</span>${s.answered.j_access ? ` · <strong class="tabular-nums" style="color:${scoreToColorHex(s.scores.j_access)}">${s.scores.j_access}</strong>` : ''}</span>
      <span class="flex gap-2">
        ${have.length ? `<button type="button" onclick="jnAccessDone(false)" class="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover">Done</button>` : ''}
      </span>
    </div>`;
}
// The questions follow a walk through the junction: reach the corner, wait, cross; then things that cover it all
const JUNCTION_GROUPS = { corner: 'Getting to the corner', waiting: 'Waiting to cross', crossing: 'Crossing', overall: 'All around the junction' };
// Flyovers and metro viaducts change a junction: leftover space by the pillars becomes the refuge
const JUNCTION_VIADUCT = [
  { id: 'none', label: 'No' },
  { id: 'flyover', label: 'Flyover' },
  { id: 'metro', label: 'Metro viaduct' },
  { id: 'both', label: 'Both' }
];
const JN_NO_FOOTPATH_WAIT = 'No footpaths: people wait in the road.';
const JUNCTION_ARMS = [
  { id: '3', label: '3 roads (T or Y)' },
  { id: '4', label: '4 roads (X)' },
  { id: '5plus', label: '5 or more' }
];
const JUNCTION_SAME_M = 35;           // ratings this close count as the same junction
const JUNCTION_CACHE_KEY = 'sow_junction_audits_v1';
const JUNCTION_STEPS = [
  { n: 1, label: 'Where', short: 'Where' },
  { n: 2, label: 'About the junction', short: 'About' },
  { n: 3, label: 'Rate', short: 'Rate' },
  { n: 4, label: 'Check & submit', short: 'Check' }
];

let rateKind = 'street';              // which form Submit rating shows: 'street' | 'junction'
let junctionRatings = [];             // all junction ratings (normalized)
let allJunctions = [];                // grouped by junction
let junctionSession = null;
let jnStep = 1;
let jnDirty = false;
let jnMap = null, jnMarker = null, jnExistingLayer = null;
let jnSearchResults = [];
let jnExpanded = new Set();
let junctionLayerGroup = null;
let junctionTableMissing = false;

function blankJunctionSession() {
  return {
    kind: 'junction',
    submissionId: generatePrimaryReviewId().replace(/^REV-/, 'JCT-'),
    junctionId: null,
    junctionName: '',
    point: null,
    auditDate: getTodayIsoDate(),
    timingSlot: null,
    junctionType: null,
    arms: null,
    footpaths: null,
    viaduct: null,
    cornerItems: [],
    accessItems: [],
    locality: '',
    scores: {},
    answered: {},
    parts: {},
    timing: {},
    notes: {},
    issues: [],
    reviewerName: '',
    reviewerTouched: false,
    userId: null,
    createdAt: null,
    monsoon: {}
  };
}

function normalizeJunctionRating(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw.point || {};
  const lat = Number(p.lat ?? raw.lat), lng = Number(p.lng ?? raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const scores = {}, answered = {}, parts = {};
  const jType = JUNCTION_TYPES.some(t => t.id === raw.junctionType) ? raw.junctionType : null;
  const fp = JUNCTION_FOOTPATHS.some(f => f.id === raw.footpaths) ? raw.footpaths : null;
  JUNCTION_PARAMETERS.forEach(pm => {
    if (pm.forTypes && jType && !pm.forTypes.includes(jType)) return;  // question doesn't apply to this junction
    if (pm.parts) {
      const ans = {};
      pm.parts.forEach(pt => { const id = raw.parts?.[pm.id]?.[pt.id]; if (pt.options.some(o => o.id === id)) ans[pt.id] = id; });
      if (Object.keys(ans).length) parts[pm.id] = ans;
      const sc = jnPartsScore(pm, ans, { footpaths: fp });
      if (sc !== undefined) { scores[pm.id] = sc; answered[pm.id] = true; return; }
      if (Object.keys(ans).length) return;  // partly answered
    }
    const v = raw.scores?.[pm.id];
    if (v === null && raw.answered?.[pm.id]) { scores[pm.id] = null; answered[pm.id] = true; }
    else if (hasRecordedScore(v)) { scores[pm.id] = Number(v); answered[pm.id] = true; }
  });
  if (fp === 'none') { scores.j_waiting = 0; answered.j_waiting = true; }
  const secs = v => { const n = Number(v); return v !== '' && v !== null && v !== undefined && Number.isFinite(n) && n >= 0 && n <= 600 ? Math.round(n) : null; };
  const timing = raw.timing && typeof raw.timing === 'object' ? { waitSec: secs(raw.timing.waitSec), greenSec: secs(raw.timing.greenSec) } : {};
  return {
    kind: 'junction',
    submissionId: String(raw.submissionId || raw.id || ''),
    junctionId: Number.isFinite(Number(raw.junctionId)) ? Number(raw.junctionId) : null,
    junctionName: String(raw.junctionName || '').slice(0, 120),
    point: { lat, lng },
    auditDate: typeof raw.auditDate === 'string' ? raw.auditDate.slice(0, 10) : '',
    timingSlot: TIMING_SLOTS.some(t => t.id === raw.timingSlot) ? raw.timingSlot : null,
    junctionType: jType,
    arms: JUNCTION_ARMS.some(a => a.id === raw.arms) ? raw.arms : null,
    footpaths: fp,
    viaduct: JUNCTION_VIADUCT.some(v => v.id === raw.viaduct) ? raw.viaduct : null,
    cornerItems: Array.isArray(raw.cornerItems) ? raw.cornerItems.filter(x => JUNCTION_CORNER_ITEMS.some(o => o.id === x)) : [],
    accessItems: Array.isArray(raw.accessItems) ? raw.accessItems.filter(x => JN_ACCESS.items.some(o => o.id === x)) : [],
    locality: String(raw.locality || '').trim().slice(0, 80),
    scores, answered, parts, timing,
    notes: raw.notes && typeof raw.notes === 'object' ? { ...raw.notes } : {},
    reviewerName: String(raw.reviewerName || '').slice(0, 60),
    userId: raw.userId || null,
    createdAt: raw.createdAt || '',
    monsoon: raw.monsoon && typeof raw.monsoon === 'object' && raw.monsoon.water ? normalizeMonsoon(raw.monsoon) : null,
    issues: Array.isArray(raw.issues) ? raw.issues.filter(x => JUNCTION_ISSUES.some(o => o.id === x)) : []
  };
}

// Weighted score over the parameters that were rated (lighting "can't tell" is left out)
function computeJunctionScore(rec) {
  let sum = 0, w = 0;
  jnParamsFor(rec).forEach(pm => {
    const v = rec?.scores?.[pm.id];
    if (hasRecordedScore(v)) { sum += Number(v) * pm.weight; w += pm.weight; }
  });
  return w > 0 ? sum / w : null;
}

function readJunctionCache() {
  try { const a = JSON.parse(localStorage.getItem(JUNCTION_CACHE_KEY) || '[]'); return Array.isArray(a) ? a.map(normalizeJunctionRating).filter(Boolean) : []; } catch (_) { return []; }
}
function writeJunctionCache() {
  try { localStorage.setItem(JUNCTION_CACHE_KEY, JSON.stringify(junctionRatings)); } catch (_) {}
}

// Group ratings into junctions; each junction's score is the median of its current ratings
function rebuildJunctions() {
  const byId = new Map();
  junctionRatings.forEach(r => {
    const id = Number(r.junctionId);
    if (!Number.isFinite(id)) return;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(r);
  });
  allJunctions = Array.from(byId.entries()).map(([id, recs]) => {
    recs.sort((a, b) => String(b.auditDate).localeCompare(String(a.auditDate)) || String(b.createdAt).localeCompare(String(a.createdAt)));
    const current = recs.filter(r => ratingAgeDays(r) <= RATING_MAX_AGE_DAYS);
    const lat = recs.reduce((s, r) => s + r.point.lat, 0) / recs.length;
    const lng = recs.reduce((s, r) => s + r.point.lng, 0) / recs.length;
    const scores = current.map(computeJunctionScore).filter(v => hasRecordedScore(v));
    const paramMedians = {};
    JUNCTION_PARAMETERS.forEach(pm => {
      const vals = current.map(r => r.scores[pm.id]).filter(v => hasRecordedScore(v));
      paramMedians[pm.id] = vals.length ? computeMedian(vals) : null;
    });
    const latest = recs[0];
    return {
      junctionId: id, name: latest.junctionName || `Junction #${id}`, point: { lat, lng },
      junctionType: latest.junctionType, arms: latest.arms, footpaths: latest.footpaths, viaduct: latest.viaduct, locality: (recs.find(r => r.locality) || {}).locality || '',
      ratings: recs, ratingCount: current.length, median: scores.length ? computeMedian(scores) : null,
      paramMedians, lastRatedDate: latest.auditDate, stale: current.length === 0
    };
  }).sort((a, b) => a.junctionId - b.junctionId);
}

function nearestJunction(p, maxM = JUNCTION_SAME_M) {
  let best = null, bestD = maxM;
  allJunctions.forEach(j => { const d = computePathLengthMeters([p, j.point]); if (d <= bestD) { bestD = d; best = j; } });
  return best;
}

async function loadJunctionRatings() {
  const cached = readJunctionCache();
  junctionRatings = cached;
  if (isSupabaseReady()) {
    try {
      const { data, error } = await withTimeout(supabaseClient.from('junction_audits').select('*').order('updated_at', { ascending: false }), DATA_LOAD_TIMEOUT_MS, 'Loading junctions');
      if (error) throw error;
      const byId = new Map();
      (data || []).forEach(row => {
        const rec = normalizeJunctionRating({ ...(row.audit_json || {}), submissionId: row.id, junctionId: row.junction_id, userId: row.user_id || row.audit_json?.userId });
        if (rec && rec.submissionId) byId.set(rec.submissionId, rec);
      });
      // keep ratings saved only in this browser (not yet synced) as well
      cached.forEach(r => { if (!byId.has(r.submissionId) && r.localOnly) byId.set(r.submissionId, r); });
      junctionRatings = Array.from(byId.values());
      junctionTableMissing = false;
    } catch (err) {
      junctionTableMissing = /junction_audits|does not exist|schema cache|relation/i.test(String(err?.message || ''));
    }
  }
  writeJunctionCache();
  rebuildJunctions();
  renderJunctionLayer();
  setTimeout(openSharedLinkIfReady, 400);
  renderSegmentSidebarList(byId('timing-filter-select')?.value || 'all');
  if (currentView === 'analytics') renderAnalyticsView(); else if (currentView === 'leaderboard') renderLeaderboardView();
  if (isManageOpen()) renderManagePanel();
  if (currentView === 'saved') renderJunctionSubmissions();
  if (currentView === 'account' && typeof renderAccountView === 'function') { try { renderAccountView(); } catch (_) {} }
}

// ---- Map: junctions drawn above the roads as concentric circles ----
function junctionIconHtml(color, faded, selected) {
  // a disc in the score colour with a white X: two roads crossing
  return `<div class="jn-icon${faded ? ' jn-faded' : ''}${selected ? ' jn-selected' : ''}" style="--jc:${color}"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.4 2.4 L7.6 7.6 M7.6 2.4 L2.4 7.6" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/></svg></div>`;
}

function renderJunctionLayer() {
  if (!leafletMap || !window.L) return;
  try {
    if (!leafletMap.getPane('junctionPane')) {
      const pane = leafletMap.createPane('junctionPane');
      pane.style.zIndex = 640;  // above road lines (overlay pane is 400), below popups
    }
    if (!junctionLayerGroup) junctionLayerGroup = window.L.layerGroup().addTo(leafletMap);
    junctionLayerGroup.clearLayers();
    const q = (byId('search-road-input')?.value || '').trim().toLowerCase();
    allJunctions.forEach(j => {
      if (q && !j.name.toLowerCase().includes(q)) return;
      const color = j.stale ? '#9CA3AF' : scoreToColorHex(j.median);
      const sel = selectedJunctionId === j.junctionId;
      const m = window.L.marker([j.point.lat, j.point.lng], {
        pane: 'junctionPane', keyboard: true, title: `${j.name} (junction)`, zIndexOffset: sel ? 1000 : 0,
        icon: window.L.divIcon({ className: 'jn-icon-wrap', html: junctionIconHtml(color, j.stale, sel), iconSize: [27, 27], iconAnchor: [13.5, 13.5] })
      });
      if (!isInspectorDrawerMode()) m.bindPopup(() => junctionPopupHtml(j), { maxWidth: 300, minWidth: 256 });
      m.on('click', () => {
        if (typeof dismissRoadTapHint === 'function') dismissRoadTapHint();
        if (isInspectorDrawerMode()) {
          // Phones: slide the sidebar in with this junction, like a road
          selectJunction(j.junctionId);
          inspectorOpen = true;
          updateInspectorVisibility();
          const content = byId('inspector-content');
          if (content) content.scrollTop = 0;
        } else {
          selectJunction(j.junctionId, { keepPopup: true });
        }
      });
      junctionLayerGroup.addLayer(m);
      m._sowJunctionId = j.junctionId;
    });
  } catch (_) {}
}

function junctionPopupHtml(j) {
  const type = (JUNCTION_TYPES.find(t => t.id === j.junctionType) || {}).label;
  const arms = (JUNCTION_ARMS.find(a => a.id === j.arms) || {}).label;
  // Same layout as a road's popup: label, name, grey details line, score bar, counts, freshness, one button
  const latest = j.ratings[0];
  const faded = !j.stale && latest && ratingAgeDays(latest) > 365;
  return `
    <div class="p-3.5 space-y-2 text-audit-ink" style="min-width:256px">
      <div>
        <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">Junction #${j.junctionId}</div>
        <div class="text-sm font-extrabold leading-snug">${escapeHtml(j.name)}</div>
        <div class="text-[11px] text-audit-muted mt-0.5">${escapeHtml([type, arms].filter(Boolean).join(' · '))}</div>
      </div>

      ${scoreRowHtml('Median junction safety score', j.median)}

      <div class="flex items-center justify-between text-[11px] text-audit-muted tabular-nums">
        <span>${j.ratings.length} rating${j.ratings.length === 1 ? '' : 's'}${j.lastRatedDate ? ` · last rated ${escapeHtml(formatReportDate(j.lastRatedDate))}` : ''}</span>
        <span>Junction</span>
      </div>
      ${freshnessNoteHtml({ stale: j.stale, ratingCount: j.ratingCount, faded })}

      <button type="button" onclick="openInspectorForJunction(${j.junctionId})"
        class="w-full mt-1 py-1.5 px-3 rounded-lg bg-audit-ink hover:bg-gray-800 text-audit-accent text-xs font-extrabold transition">
        Inspect Full Breakdown →
      </button>
    </div>`;
}

function selectJunction(junctionId, opts = {}) {
  const j = allJunctions.find(x => x.junctionId === Number(junctionId));
  if (!j) return;
  selectedJunctionId = j.junctionId;
  renderInspectorForJunction(j.junctionId);
  renderPolylinesOnMap(byId('timing-filter-select')?.value || 'all');
  renderSegmentSidebarList(byId('timing-filter-select')?.value || 'all');
  // redraw the markers so the selected one stands out (keep an open popup on the new marker)
  renderJunctionLayer();
  if (opts.keepPopup) junctionLayerGroup?.eachLayer(l => { if (l._sowJunctionId === j.junctionId && l.getPopup()) l.openPopup(); });
}

function openInspectorForJunction(junctionId) {
  leafletMap?.closePopup();
  inspectorOpen = true;
  updateInspectorVisibility();
  selectJunction(junctionId);
  const content = byId('inspector-content');
  if (content) content.scrollTop = 0;
}

function renderInspectorForJunction(junctionId) {
  const j = allJunctions.find(x => x.junctionId === Number(junctionId));
  const titleEl = byId('inspector-title');
  const contentEl = byId('inspector-content');
  if (!j || !contentEl) return;
  if (titleEl) titleEl.textContent = j.name;
  setEnglishSubtitle(j.name);
  const kick = byId('inspector-kicker'); if (kick) kick.textContent = 'Junction Inspector';
  const type = (JUNCTION_TYPES.find(t => t.id === j.junctionType) || {}).label;
  const arms = (JUNCTION_ARMS.find(a => a.id === j.arms) || {}).label;
  const color = scoreToColorHex(j.median);
  const current = j.ratings.filter(r => ratingAgeDays(r) <= RATING_MAX_AGE_DAYS);
  const scored = current.map(r => ({ r, s: computeJunctionScore(r) })).filter(x => hasRecordedScore(x.s));
  const tile = (label, vals) => {
    const med = vals.length ? computeMedian(vals) : null;
    return `<div class="rounded-xl border border-audit-line/80 bg-white/80 p-2.5">
        <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">${escapeHtml(label)}</div>
        <div class="text-sm font-extrabold tabular-nums mt-0.5" style="color:${med !== null ? scoreToColorHex(med) : '#94A3B8'}">${med !== null ? med.toFixed(1) : '—'}</div>
        <div class="text-[10px] text-audit-muted tabular-nums">${vals.length} rating${vals.length === 1 ? '' : 's'}</div>
      </div>`;
  };
  const slotGrid = TIMING_SLOTS.map(slot => tile(slot.label, scored.filter(x => x.r.timingSlot === slot.id).map(x => x.s))).join('');
  const seasonGrid = SEASONS.map(se => tile(se.label, scored.filter(x => seasonOf(x.r.auditDate) === se.id).map(x => x.s))).join('');
  const paramRows = JUNCTION_PARAMETERS.map(pm => {
    const v = j.paramMedians[pm.id];
    return `<div class="py-2 flex items-center justify-between gap-3">
        <div class="min-w-0 flex items-baseline gap-1.5">
          <span class="text-xs font-semibold text-audit-ink truncate">${escapeHtml(pm.name)}</span>
          <span class="text-[11px] text-audit-muted tabular-nums shrink-0" title="Weight: ${pm.weight}%">${pm.weight}%</span>
        </div>
        <span class="text-xs font-extrabold tabular-nums shrink-0" style="color:${v !== null ? scoreToColorHex(v) : '#94A3B8'}">${v !== null ? `${Number(v).toFixed(1)} / 100` : '—'}</span>
      </div>`;
  }).join('');
  const issues = junctionIssuesHtml(current);
  const monsoon = summarizeMonsoon(current.filter(r => r.monsoon).map(r => r.monsoon));
  const cards = j.ratings.map(r => {
    const s = computeJunctionScore(r);
    const old = ratingAgeDays(r) > RATING_MAX_AGE_DAYS;
    const slot = (TIMING_SLOTS.find(t => t.id === r.timingSlot) || {}).label || '';
    return `<div class="flex items-center justify-between gap-2 rounded-xl border border-audit-line/80 bg-white/80 px-3 py-2 text-xs${old ? ' opacity-60' : ''}">
        <div class="min-w-0">
          <div class="font-bold text-audit-ink truncate">${escapeHtml(r.reviewerName || 'Anonymous')}</div>
          <div class="text-[10px] uppercase font-semibold text-audit-muted">${escapeHtml(formatReportDate(r.auditDate))}${slot ? ' · ' + escapeHtml(slot) : ''}${old ? ' · older than 2 years' : ''}</div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="font-extrabold text-sm tabular-nums" style="color:${scoreToColorHex(s)}">${hasRecordedScore(s) ? s.toFixed(1) : '—'}</span>
          <button type="button" onclick="downloadJunctionReport(this, '${escapeAttr(r.submissionId)}')" class="px-2 py-1 rounded-lg text-[10px] font-bold bg-gray-100 text-audit-ink hover:bg-gray-200" title="Download the report card">PDF</button>
        </div>
      </div>`;
  }).join('');
  contentEl.innerHTML = `
    <div class="pb-3 border-b border-audit-line/70 space-y-2.5">
      <div class="flex items-center gap-2">
        ${junctionIconHtml(color, j.stale).replace('jn-icon', 'jn-icon jn-inline')}
        <span class="text-[11px] font-bold uppercase tracking-wider text-audit-muted tabular-nums">Junction #${j.junctionId}</span>
      </div>
      <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
        ${type ? `<span class="px-2 py-0.5 rounded-md bg-white/90 border border-audit-line font-bold text-audit-ink">${escapeHtml(type)}</span>` : ''}
        ${arms ? `<span class="px-2 py-0.5 rounded-md bg-white/90 border border-audit-line font-bold text-audit-ink">${escapeHtml(arms)}</span>` : ''}
      </div>
      ${scoreRowHtml('Median junction safety score', j.median, 'lg', hintIcon("The middle score of this junction's ratings from the last two years. Junction scores are kept separate from the city's street walkability score."))}
      ${issues ? `<div class="space-y-1"><div class="text-[11px] font-bold text-audit-ink">Problems people saw</div>${issues}</div>` : ''}
      <div class="grid grid-cols-2 gap-2 pt-1 text-[11px] text-audit-slate tabular-nums">
        <div class="col-span-2"><span class="text-audit-muted">Last rated:</span> <strong>${j.lastRatedDate ? escapeHtml(formatReportDate(j.lastRatedDate)) : '—'}</strong>${j.ratings.length !== j.ratingCount ? ` <span class="text-audit-muted">· ${j.ratings.length - j.ratingCount} older than 2 years, not counted</span>` : ''}</div>
        <div><span class="text-audit-muted">Ratings:</span> <strong>${j.ratings.length}</strong></div>
        <div><span class="text-audit-muted">Location:</span> <strong>${j.point.lat.toFixed(5)}, ${j.point.lng.toFixed(5)}</strong></div>
      </div>
      <div class="flex items-center gap-2 pt-1">
        <button type="button" onclick="rateExistingJunction(${j.junctionId})" class="flex-1 py-2 px-3 rounded-xl bg-audit-accent hover:bg-audit-accentHover text-audit-ink text-xs font-extrabold transition">Rate this junction</button>
        <button type="button" onclick="leafletMap && leafletMap.setView([${j.point.lat}, ${j.point.lng}], 17)" class="py-2 px-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-audit-ink text-xs font-bold transition">Zoom to</button>
      </div>
    </div>
    <div class="space-y-2">
      <h4 class="inspector-section-heading text-xs font-extrabold uppercase tracking-wider">Scores by parameter${hintIcon("The median rating for each parameter across this junction's ratings. The % is how much that parameter counts towards the score.")}</h4>
      <div class="rounded-xl border border-audit-line/80 bg-white/80 px-3.5 py-1 divide-y divide-audit-line/70">${paramRows}</div>
    </div>
    <div class="space-y-2">
      <h4 class="inspector-section-heading text-xs font-extrabold uppercase tracking-wider">Safety by time of day${hintIcon('The median score of ratings made in each part of the day. A dash means nobody has rated this junction at that time yet.')}</h4>
      <div class="grid grid-cols-4 gap-2">${slotGrid}</div>
    </div>
    <div class="space-y-2">
      <h4 class="inspector-section-heading text-xs font-extrabold uppercase tracking-wider">Safety by season${hintIcon('Monsoon is 1 June to 15 October, winter 16 October to 15 March, summer 16 March to 31 May.')}</h4>
      <div class="grid grid-cols-3 gap-2">${seasonGrid}</div>
      ${monsoon ? monsoonStripHtml(monsoon, 'Monsoon conditions') : ''}
    </div>
    <div class="space-y-2">
      <h4 class="inspector-section-heading text-xs font-extrabold uppercase tracking-wider">Ratings (${j.ratings.length})</h4>
      <div class="space-y-1.5">${cards}</div>
    </div>`;
}

function focusJunctionOnMap(junctionId) {
  const j = allJunctions.find(x => x.junctionId === Number(junctionId));
  switchAppMode('dashboard');
  setTimeout(() => {
    if (!leafletMap || !j) return;
    leafletMap.setView([j.point.lat, j.point.lng], 17);
    if (isInspectorDrawerMode()) openInspectorForJunction(j.junctionId);
    else selectJunction(j.junctionId, { keepPopup: true });
    junctionLayerGroup?.eachLayer(l => { if (l._sowJunctionId === j.junctionId && l.getPopup()) l.openPopup(); });
  }, 250);
}

// ---- Choosing what to rate ----
function maybeAskRateKind() {
  if (currentSession?.isEditingSavedEntry) return;
  const streetBusy = hasUnsavedAuditChanges();
  const jnBusy = rateKind === 'junction' && jnDirty;
  if (streetBusy || jnBusy) return;
  byId('rate-kind-modal')?.classList.remove('hidden');
}
function closeRateKindModal() { byId('rate-kind-modal')?.classList.add('hidden'); }

function chooseRateKind(kind) {
  closeRateKindModal();
  setRateKind(kind);
}

function setRateKind(kind) {
  rateKind = kind === 'junction' ? 'junction' : 'street';
  document.body.classList.toggle('rate-junction', rateKind === 'junction');
  const h = byId('submit-title-text');
  if (h) h.textContent = rateKind === 'junction' ? 'Rate how safe a junction is to cross.' : 'Rate the walkability of a road.';
  const t = byId('submit-time-chip-text');
  if (t) t.textContent = rateKind === 'junction' ? 'About 3 minutes' : 'About 5 minutes';
  if (rateKind === 'junction') {
    if (!junctionSession) { junctionSession = blankJunctionSession(); jnStep = 1; }
    renderJunctionForm();
  } else {
    setTimeout(() => { try { leafletMapInstance?.invalidateSize(); } catch (_) {} }, 60);
  }
}

function rateExistingJunction(junctionId) {
  const j = allJunctions.find(x => x.junctionId === Number(junctionId));
  if (!j) return;
  leafletMap?.closePopup();
  switchAppMode('audit');
  junctionSession = blankJunctionSession();
  junctionSession.junctionId = j.junctionId;
  junctionSession.junctionName = j.name;
  junctionSession.point = { ...j.point };
  junctionSession.junctionType = j.junctionType;
  junctionSession.arms = j.arms;
  junctionSession.footpaths = j.footpaths || null;
  junctionSession.viaduct = j.viaduct || null;
  if (junctionSession.footpaths) jnPruneAnswers(junctionSession);
  jnStep = 2;
  jnDirty = false;
  setRateKind('junction');
}

// ---- The junction form ----
function jnMarkDirty() { jnDirty = true; }

function renderJunctionForm() {
  const s = junctionSession;
  if (!s) return;
  document.querySelectorAll('#junction-form [data-jstep]').forEach(el => {
    el.classList.toggle('step-hidden', Number(el.dataset.jstep) !== jnStep);
  });
  const bar = byId('jn-editing-bar');
  if (bar) {
    bar.classList.toggle('hidden', !s.isEditing);
    if (s.isEditing) bar.innerHTML = `<div class="rounded-2xl bg-audit-accentSoft border border-audit-accent px-4 py-3 text-xs sm:text-sm text-audit-ink flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
      <span><strong class="font-extrabold">Editing junction rating</strong> ${escapeHtml(s.submissionId)} · by ${escapeHtml(s.reviewerName || 'Anonymous')}</span>
      <button type="button" onclick="cancelJunctionEdit()" class="self-start sm:self-auto px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-gray-300 hover:bg-gray-50">Cancel editing</button></div>`;
  }
  // stepper
  const stepper = byId('jn-stepper');
  if (stepper) stepper.innerHTML = `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs px-3 sm:px-4 py-2.5 space-y-2">
      <ol class="grid grid-cols-4 gap-1.5">${JUNCTION_STEPS.map(st => {
        const on = st.n === jnStep, done = st.n < jnStep;
        return `<li><button type="button" onclick="jnJump(${st.n})" ${on ? 'aria-current="step"' : ''} class="w-full flex items-center gap-1.5 sm:gap-2 rounded-xl px-1.5 sm:px-2.5 py-1.5 text-left transition ${on ? 'bg-audit-accentSoft ring-1 ring-audit-accent' : 'hover:bg-gray-50'}">
          <span class="w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-extrabold ${done ? 'bg-emerald-600 text-white' : (on ? 'bg-audit-ink text-audit-accent' : 'bg-gray-100 text-audit-slate')}">${done ? '✓' : st.n}</span>
          <span class="min-w-0 text-[11px] sm:text-xs font-bold ${on ? 'text-audit-ink' : 'text-audit-slate'} truncate"><span class="sm:hidden">${st.short}</span><span class="hidden sm:inline">${st.label}</span></span></button></li>`;
      }).join('')}</ol>
      <div class="flex items-center gap-2"><div class="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full bg-audit-accent transition-all" style="width:${Math.round(((jnStep - 1) / 3) * 100)}%"></div></div>
        <span class="text-[11px] font-semibold text-audit-muted tabular-nums">${jnStep === 3 ? `${jnParamsFor(s).filter(p => s.answered[p.id]).length} of ${jnParamsFor(s).length} rated` : `Step ${jnStep} of 4`}</span></div>
    </div>`;
  // step 1
  const nameIn = byId('jn-name'); if (nameIn && document.activeElement !== nameIn) nameIn.value = s.junctionName || '';
  const locIn = byId('jn-locality'); if (locIn && document.activeElement !== locIn) locIn.value = s.locality || '';
  updateLocalityNewNote('jn-locality', 'jn-locality-new-note');
  const dateIn = byId('jn-date'); if (dateIn) { dateIn.value = s.auditDate || ''; dateIn.max = getTodayIsoDate(); }
  const where = byId('jn-where-note');
  if (where) {
    const existing = s.junctionId ? allJunctions.find(j => j.junctionId === s.junctionId) : null;
    where.innerHTML = !s.point
      ? 'Tap the centre of the junction on the map, or search for it.'
      : (existing ? `<strong>${escapeHtml(existing.name)}</strong> is already on the map (${existing.ratingCount} rating${existing.ratingCount === 1 ? '' : 's'}). Your rating will be added to it.`
                  : 'New junction. Drag the pin if it is not quite at the centre.');
  }
  if (jnStep === 1) setTimeout(initJunctionMap, 30);
  // step 2
  const chips = (list, cur, fn) => list.map(o => `<button type="button" role="radio" aria-checked="${cur === o.id}" onclick="${fn}('${o.id}')"
      class="px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold transition ${cur === o.id ? 'bg-audit-accentSoft border-audit-ink ring-1 ring-audit-ink text-audit-ink' : 'bg-white border-gray-300 text-audit-slate hover:bg-gray-50'}">${escapeHtml(o.label)}</button>`).join('');
  const typeBox = byId('jn-type'); if (typeBox) typeBox.innerHTML = chips(JUNCTION_TYPES, s.junctionType, 'jnSetType');
  JN_ABOUT_FIELDS.forEach(([box, key]) => { if (s[key]) jnMarkPending(box, false); });
  const fpBox = byId('jn-footpaths'); if (fpBox) fpBox.innerHTML = chips(JUNCTION_FOOTPATHS, s.footpaths, 'jnSetFootpaths');
  const vdBox = byId('jn-viaduct'); if (vdBox) vdBox.innerHTML = chips(JUNCTION_VIADUCT, s.viaduct, 'jnSetViaduct');
  const armsBox = byId('jn-arms'); if (armsBox) armsBox.innerHTML = chips(JUNCTION_ARMS, s.arms, 'jnSetArms');
  const slotBox = byId('jn-slot'); if (slotBox) slotBox.innerHTML = chips(TIMING_SLOTS.map(t => ({ id: t.id, label: t.label })), s.timingSlot, 'jnSetSlot');
  // Signed in: start with the account name (people can still change it)
  // Signed in: the reviewer is the account (new ratings) or the rating's own reviewer (edits), locked
  if (isSignedIn() && !s.isEditing) s.reviewerName = currentUserDisplayName();
  const rev = byId('jn-reviewer');
  if (rev) {
    const locked = isSignedIn();
    if (document.activeElement !== rev || locked) rev.value = s.reviewerName || '';
    rev.placeholder = isSignedIn() && !s.isEditing ? currentUserDisplayName() : 'Leave blank to stay anonymous';
    rev.readOnly = locked;
    rev.title = locked ? (s.isEditing ? 'The reviewer of a saved rating stays as it was' : 'Your account name is used as the reviewer') : '';
    rev.classList.toggle('cursor-not-allowed', locked);
    rev.classList.toggle('bg-gray-100', locked);
    rev.classList.toggle('text-audit-slate', locked);
  }
  const revNote = byId('jn-reviewer-note');
  if (revNote) revNote.innerHTML = s.isEditing ? '' : isSignedIn()
    ? `<span class="inline-block w-2 h-2 rounded-full bg-emerald-500 mr-1.5 align-middle"></span>Signed in as <strong>${escapeHtml(currentUserDisplayName())}</strong>. This rating counts toward your contributions.`
    : 'No account needed. <button type="button" onclick="switchView(\'account\')" class="font-bold underline">Sign in</button> to have it count toward your contributions.';
  // step 3
  if (jnStep === 3) { renderJunctionParams(); renderJunctionIssues(); renderMonsoonCard('junction'); }
  // step 4
  if (jnStep === 4) renderJunctionReview();
  // nav
  const nav = byId('jn-nav');
  if (nav) nav.innerHTML = `
    <div class="bg-white rounded-2xl border border-audit-line shadow-lg px-3 sm:px-4 py-2.5 flex items-center justify-between gap-3">
      <button type="button" onclick="jnBack()" ${jnStep === 1 ? 'disabled' : ''} class="px-4 py-2.5 rounded-xl text-sm font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 disabled:opacity-40">Back</button>
      ${jnStep < 4
        ? `<button type="button" onclick="jnNext()" class="px-5 py-2.5 rounded-xl text-sm font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover">Next: ${escapeHtml(JUNCTION_STEPS[jnStep].label)} →</button>`
        : `<button id="jn-submit-btn" type="button" onclick="submitJunctionRating()" class="px-5 py-2.5 rounded-xl text-sm font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover">${s.isEditing ? 'Save changes' : 'Submit junction rating'}</button>`}
    </div>`;
}

function jnSetType(v) {
  const s = junctionSession;
  s.junctionType = v;
  jnPruneAnswers(s);
  jnMarkDirty(); renderJunctionForm();
}
function jnSetFootpaths(v) {
  const s = junctionSession;
  if (s.footpaths === 'none' && v !== 'none') { delete s.scores.j_waiting; delete s.answered.j_waiting; }  // was fixed at 0: ask it now
  s.footpaths = v; jnPruneAnswers(s); jnMarkDirty(); renderJunctionForm(); }
function jnSetViaduct(v) { junctionSession.viaduct = v; jnPruneAnswers(junctionSession); jnMarkDirty(); renderJunctionForm(); }
function jnSetArms(v) { junctionSession.arms = v; jnMarkDirty(); renderJunctionForm(); }
function jnSetSlot(v) { junctionSession.timingSlot = v; jnPruneAnswers(junctionSession); jnMarkDirty(); renderJunctionForm(); }
function jnInput(field, v) {
  junctionSession[field] = v;
  if (field === 'reviewerName') junctionSession.reviewerTouched = true;
  if (field === 'locality') { junctionSession.localityTouched = true; updateLocalityNewNote('jn-locality', 'jn-locality-new-note'); }
  jnMarkDirty();
  if (field === 'auditDate') { jnPruneAnswers(junctionSession); renderJunctionForm(); }
}

function jnToggleIssue(id) {
  const s = junctionSession;
  if (id === 'walk_eaten') s.autoWalkEaten = false;   // the rater decided
  const set = new Set(s.issues || []);
  if (set.has(id)) set.delete(id); else set.add(id);
  s.issues = JUNCTION_ISSUES.map(o => o.id).filter(x => set.has(x));
  jnMarkDirty();
  renderJunctionIssues();
}

function renderJunctionIssues() {
  const box = byId('jn-issues');
  const s = junctionSession;
  if (!box || !s) return;
  box.innerHTML = `<div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-2.5">
      <div><h3 class="text-base font-bold text-audit-ink">Anything else you saw? <span class="text-xs font-semibold text-audit-muted">(optional, not scored)</span></h3>
        <p class="text-xs text-audit-muted mt-1">Tick what you noticed while you were there.</p></div>
      <div class="flex flex-wrap gap-2">${JUNCTION_ISSUES.filter(o => !o.forTypes || o.forTypes.includes(s.junctionType)).map(o => {
        const on = (s.issues || []).includes(o.id);
        return `<button type="button" role="checkbox" aria-checked="${on}" onclick="jnToggleIssue('${o.id}')"
          class="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold border transition ${on ? 'bg-audit-ink text-white border-audit-ink' : 'bg-white text-audit-ink border-gray-300 hover:bg-gray-50'}">
          <span class="w-4 h-4 rounded border-2 ${on ? 'border-white' : 'border-gray-400'} inline-flex items-center justify-center text-[10px]" aria-hidden="true">${on ? '✓' : ''}</span>${escapeHtml(o.label)}</button>`;
      }).join('')}</div>
    </div>`;
}

// Problems across a junction's ratings: ticked issues plus a planted / fenced median
function junctionIssueSummary(ratings) {
  const out = [];
  const n = ratings.length;
  if (!n) return out;
  JUNCTION_ISSUES.forEach(o => {
    const c = ratings.filter(r => (r.issues || []).includes(o.id)).length;
    if (c) out.push({ label: o.label, count: c, of: n });
  });
  JUNCTION_PARAMETERS.forEach(pm => (pm.levels || []).filter(l => l.flag).forEach(l => {
    const c = ratings.filter(r => r.scores && r.scores[pm.id] === l.score).length;
    if (c) out.push({ label: l.flag, count: c, of: n });
  }));
  return out;
}

function junctionIssuesHtml(ratings) {
  const list = junctionIssueSummary(ratings);
  if (!list.length) return '';
  return `<div class="flex flex-wrap gap-1">${list.map(i => `<span class="inline-block px-2 py-0.5 rounded-full bg-rose-50 text-rose-900 border border-rose-200 text-[10px] font-bold">${escapeHtml(i.label)}${i.of > 1 ? ` · ${i.count} of ${i.of}` : ''}</span>`).join('')}</div>`;
}

// The About step's required questions: highlighted while unanswered after "Next" was pressed
const JN_ABOUT_FIELDS = [['jn-footpaths', 'footpaths'], ['jn-type', 'junctionType'], ['jn-viaduct', 'viaduct'], ['jn-arms', 'arms'], ['jn-slot', 'timingSlot']];
function jnMarkPending(boxId, on) {
  const box = byId(boxId), wrap = box?.parentElement;
  if (!wrap) return;
  wrap.classList.toggle('jn-pending', !!on);
  let tag = wrap.querySelector('.jn-pending-tag');
  if (on && !tag) {
    tag = document.createElement('span');
    tag.className = 'jn-pending-tag ml-2 text-[11px] font-bold normal-case tracking-normal text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5';
    tag.textContent = 'Still to pick';
    wrap.firstElementChild?.appendChild(tag);
  } else if (!on && tag) tag.remove();
}
function jnFail(msg, el) {
  showBanner(msg, 'warn');
  if (el) setTimeout(() => { try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus?.(); } catch (_) {} }, 60);
  return false;
}
function jnValidate(step) {
  const s = junctionSession;
  if (step === 1) {
    if (!s.point) return jnFail('Please tap the junction on the map, or search for it.', byId('jn-map'));
    if (!String(s.junctionName || '').trim()) return jnFail('Please give the junction a name, e.g. "SV Road and Linking Road".', byId('jn-name'));
    if (s.auditDate > getTodayIsoDate()) return jnFail('The date cannot be in the future.', byId('jn-date'));
  }
  if (step === 2) {
    // mark every question still to answer, then point to the first
    JN_ABOUT_FIELDS.forEach(([box, key]) => jnMarkPending(box, !s[key]));
    if (!s.footpaths) return jnFail('Please say whether there are footpaths at this junction.', byId('jn-footpaths'));
    if (!s.junctionType) return jnFail('Please choose how the junction is controlled.', byId('jn-type'));
    if (!s.viaduct) return jnFail('Please say whether there is a flyover or metro viaduct here.', byId('jn-viaduct'));
    if (!s.arms) return jnFail('Please choose how many roads meet here.', byId('jn-arms'));
    if (!s.timingSlot) return jnFail('Please choose the time of day you were there.', byId('jn-slot'));
  }
  if (step === 3) {
    const missing = jnParamsFor(s).filter(p => !s.answered[p.id]);
    if (missing.length) { s.showPending = true; renderJunctionParams(); return jnFail(`${missing.length} still to rate: ${missing.map(p => p.name).slice(0, 2).join(', ')}${missing.length > 2 ? '…' : ''}.`, byId(`jn-card-${missing[0].id}`)); }
    const gap = monsoonMissing('junction');
    if (gap.length) { renderMonsoonCard('junction'); return jnFail(`Monsoon conditions: please answer ${gap.join(', ')}.`, byId('jn-monsoon-card')); }
  }
  return true;
}
function jnGoTo(n) {
  jnStep = Math.max(1, Math.min(4, n));
  hideBanner();
  renderJunctionForm();
  const top = byId('jn-stepper');
  if (top) window.scrollTo({ top: Math.max(0, top.getBoundingClientRect().top + window.scrollY - 8), behavior: 'smooth' });
}
function jnNext() { if (jnValidate(jnStep)) jnGoTo(jnStep + 1); }
function jnBack() { jnGoTo(jnStep - 1); }
function jnJump(n) {
  if (n <= jnStep) { jnGoTo(n); return; }
  for (let st = jnStep; st < n; st++) if (!jnValidate(st)) { if (st !== jnStep) jnGoTo(st); return; }
  jnGoTo(n);
}

// Step 1 map: one pin at the centre of the junction
function initJunctionMap() {
  const el = byId('jn-map');
  if (!el || !window.L || el.offsetParent === null) return;
  if (!jnMap) {
    jnMap = window.L.map(el, { center: [19.076, 72.8777], zoom: 12, zoomControl: true });
    window.L.tileLayer(TILE_CONFIGS.street.url, baseTileOptions(TILE_CONFIGS.street)).addTo(jnMap);
    jnExistingLayer = window.L.layerGroup().addTo(jnMap);
    jnMap.on('click', e => placeJunctionPin({ lat: e.latlng.lat, lng: e.latlng.lng }));
  }
  jnMap.invalidateSize();
  jnExistingLayer.clearLayers();
  allJunctions.forEach(j => {
    window.L.marker([j.point.lat, j.point.lng], { interactive: true, title: j.name,
      icon: window.L.divIcon({ className: 'jn-icon-wrap', html: junctionIconHtml(j.stale ? '#9CA3AF' : scoreToColorHex(j.median), j.stale), iconSize: [20, 20], iconAnchor: [10, 10] }) })
      .on('click', () => placeJunctionPin({ ...j.point }))
      .bindTooltip(`${j.name} (rated)`, { direction: 'top', offset: [0, -10] })
      .addTo(jnExistingLayer);
  });
  const p = junctionSession?.point;
  if (p) {
    if (!jnMarker) {
      jnMarker = window.L.marker([p.lat, p.lng], { draggable: true, zIndexOffset: 1000,
        icon: window.L.divIcon({ className: 'jn-icon-wrap', html: '<div class="jn-icon jn-pick" style="--jc:#14181F"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.4 2.4 L7.6 7.6 M7.6 2.4 L2.4 7.6" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/></svg></div>', iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(jnMap);
      jnMarker.on('dragend', ev => placeJunctionPin(ev.target.getLatLng(), true));
    } else jnMarker.setLatLng([p.lat, p.lng]);
    if (!jnMap._sowCentredOn || jnMap._sowCentredOn !== `${p.lat},${p.lng}`) { jnMap.setView([p.lat, p.lng], Math.max(jnMap.getZoom(), 17)); jnMap._sowCentredOn = `${p.lat},${p.lng}`; }
  } else if (jnMarker) { jnMap.removeLayer(jnMarker); jnMarker = null; }
}

function placeJunctionPin(latlng, dragged = false) {
  const s = junctionSession;
  if (!s) return;
  const p = { lat: Number(latlng.lat), lng: Number(latlng.lng) };
  if (!isPointWithinMMR(p)) { showBanner('Please choose a junction inside the Mumbai region.', 'warn'); initJunctionMap(); return; }
  jnMarkDirty();
  const existing = nearestJunction(p);
  if (existing) {
    s.junctionId = existing.junctionId;
    s.point = { ...existing.point };
    s.junctionName = existing.name;
    if (!s.junctionType) s.junctionType = existing.junctionType;
    if (!s.arms) s.arms = existing.arms;
    if (!s.footpaths && existing.footpaths) { s.footpaths = existing.footpaths; jnPruneAnswers(s); }
    if (!s.viaduct && existing.viaduct) s.viaduct = existing.viaduct;
    if (!s.localityTouched && existing.locality) s.locality = existing.locality;
  } else {
    const wasExisting = s.junctionId;
    s.junctionId = null;
    s.point = p;
    if (wasExisting) s.junctionName = '';
    if (!String(s.junctionName || '').trim()) {
      reverseGeocodeName(p).then(n => {
        if (junctionSession === s && !String(s.junctionName || '').trim() && n) { s.junctionName = `Junction near ${n}`; renderJunctionForm(); }
      });
    }
  }
  if (!s.localityTouched && !existing) s.locality = nearestRoadLocality(s.point) || s.locality || '';
  if (jnMap && !dragged) jnMap._sowCentredOn = null;
  renderJunctionForm();
}
// Neighbourhood of the nearest rated road (within 400 m), to start the junction's neighbourhood box
function nearestRoadLocality(pt) {
  if (!pt) return '';
  const p = toXY(pt);
  let best = null, bestD = 400;
  (allSegments || []).forEach(seg => {
    if (!seg.locality) return;
    segmentLines(seg).forEach(l => { const d = distToLineXY(p, l.map(toXY)); if (d < bestD) { bestD = d; best = seg; } });
  });
  return best ? canonicalNeighbourhood(best.locality) : '';
}

async function searchJunctionPlace() {
  const q = String(byId('jn-search')?.value || '').trim();
  const box = byId('jn-search-results');
  if (!box) return;
  if (q.length < 3) { box.innerHTML = '<p class="text-[11px] text-audit-muted">Type at least 3 letters.</p>'; return; }
  box.innerHTML = '<p class="text-[11px] text-audit-muted">Searching…</p>';
  let rows = [];
  try {
    if (useOlaMaps() && !olaSearchBroken) {
      const res = await fetch(`https://api.olamaps.io/places/v1/autocomplete?input=${encodeURIComponent(q)}&location=${MUMBAI_CENTRE.lat},${MUMBAI_CENTRE.lng}&radius=60000&api_key=${encodeURIComponent(OLA_MAPS_API_KEY)}`);
      if (!res.ok) { markOlaRefused(new Error(`HTTP ${res.status}`)); throw new Error('ola'); }
      rows = parseOlaPredictions(await res.json());
    } else throw new Error('use osm');
  } catch (_) {
    try {
      const res = await fetch(`${NOMINATIM_URL}?format=jsonv2&limit=5&countrycodes=in&bounded=1&viewbox=${mmrViewbox()}&accept-language=en&q=${encodeURIComponent(q)}`);
      rows = res.ok ? (await res.json()).map(r => ({ lat: Number(r.lat), lng: Number(r.lon), name: shortPlaceName(r) })) : [];
    } catch (_) { rows = []; }
  }
  jnSearchResults = rows.filter(r => r.placeId || (Number.isFinite(r.lat) && isPointWithinMMR(r))).slice(0, 6);
  box.innerHTML = jnSearchResults.length
    ? jnSearchResults.map((r, i) => `<button type="button" onclick="pickJunctionPlace(${i})" class="w-full text-left rounded-lg px-2.5 py-2 text-xs text-audit-ink bg-gray-50 hover:bg-audit-accentSoft">${escapeHtml(r.name)}</button>`).join('')
    : '<p class="text-[11px] text-audit-muted">Nothing found in the Mumbai region. Try the two road names, e.g. "SV Road Linking Road".</p>';
}

async function pickJunctionPlace(i) {
  const r = jnSearchResults[i];
  if (!r) return;
  if (!Number.isFinite(r.lat) && r.placeId && useOlaMaps()) { try { Object.assign(r, await olaPlaceLocation(r.placeId)); } catch (_) {} }
  if (!Number.isFinite(r.lat)) return;
  const box = byId('jn-search-results'); if (box) box.innerHTML = '';
  if (!String(junctionSession.junctionName || '').trim()) junctionSession.junctionName = String(r.name || '').split(',')[0].trim();
  placeJunctionPin(r);
}

// Step 3: tap cards for the eight parameters
function jnPick(id, value) {
  const s = junctionSession;
  const before = cardTopNow(`jn-card-${id}`);
  s.scores[id] = value === 'null' ? null : Number(value);
  s.answered[id] = true;
  jnExpanded.delete(id);
  jnMarkDirty();
  renderJunctionForm();
  settleAfterPick(`jn-card-${id}`, before, true, 'jn-stepper');
}
function jnPickPart(id, partId, optId) {
  const s = junctionSession;
  const pm = JUNCTION_PARAMETERS.find(p => p.id === id);
  if (!s || !pm) return;
  const before = cardTopNow(`jn-card-${id}`);
  if (!s.parts) s.parts = {};
  s.parts[id] = { ...(s.parts[id] || {}), [partId]: optId };
  if (id === 'j_corners' && optId === 'o1') s.cornerItems = [];   // all corners clear: nothing ticked
  // no walk signal at all means there is no walk phase either
  if (id === 'j_signal' && partId === 'wait') {
    const issues = new Set(s.issues || []);
    if (optId === 'w0') {
      s.parts.j_signal.green = 'g0'; s.autoGreen = true;
      if (!issues.has('walk_eaten')) { issues.add('walk_eaten'); s.autoWalkEaten = true; }   // vehicles move through the whole cycle
    } else {
      if (s.autoGreen && s.parts.j_signal.green === 'g0') { delete s.parts.j_signal.green; s.autoGreen = false; }
      if (s.autoWalkEaten) { issues.delete('walk_eaten'); s.autoWalkEaten = false; }
    }
    s.issues = JUNCTION_ISSUES.map(o => o.id).filter(x => issues.has(x));
  }
  if (id === 'j_signal' && partId === 'green') s.autoGreen = false;
  let sc = jnPartsScore(pm, s.parts[id], s);
  if (id === 'j_corners') sc = jnRefreshCorners(s) ? s.scores.j_corners : undefined;
  if (sc !== undefined) { s.scores[id] = sc; s.answered[id] = true; jnExpanded.delete(id); }
  else { delete s.scores[id]; delete s.answered[id]; jnExpanded.add(id); }
  jnMarkDirty();
  renderJunctionForm();
  settleAfterPick(`jn-card-${id}`, before, sc !== undefined, 'jn-stepper');
}
function jnTiming(field, v) {
  const s = junctionSession; if (!s) return;
  if (!s.timing) s.timing = {};
  const n = Number(v);
  s.timing[field] = v === '' || !Number.isFinite(n) ? null : Math.max(0, Math.min(600, Math.round(n)));
  jnMarkDirty();
}
function jnChange(id) { jnExpanded.add(id); renderJunctionParams(); }
function jnNote(id, v) { junctionSession.notes[id] = v; jnMarkDirty(); }

// Small drawings under "What does this mean?" for the two halves of Crossing Safety
function crossingExplainerHtml(kind) {
  const across = kind === 'across';
  // Both drawings share one layout: a main road running left to right, with a footpath on each side
  const base = `<rect x="0" y="0" width="240" height="170" fill="#E5E7EB"/>
      <rect x="0" y="50" width="240" height="16" fill="#C3C8D0"/><rect x="0" y="114" width="240" height="16" fill="#C3C8D0"/>
      <rect x="0" y="66" width="240" height="48" fill="#4B5563"/>
      <line x1="0" y1="66" x2="240" y2="66" stroke="#9CA3AF" stroke-width="1.2"/><line x1="0" y1="114" x2="240" y2="114" stroke="#9CA3AF" stroke-width="1.2"/>`;
  const centreLine = (from, to) => `<line x1="${from}" y1="90" x2="${to}" y2="90" stroke="#FDE68A" stroke-width="1.2" stroke-dasharray="7 5"/>`;
  const svg = across ? `<svg viewBox="0 0 240 170" class="w-full max-w-[15rem] sm:w-56 shrink-0 rounded-lg bg-white border border-amber-200" role="img" aria-label="Drawing of a main road seen from above: a zebra crossing goes from the footpath on one side to the footpath on the other, through a refuge island in the middle.">
      ${base}${centreLine(0, 240)}
      ${[68, 74, 80, 98, 104, 110].map(y => `<rect x="102" y="${y}" width="36" height="3" fill="#fff"/>`).join('')}
      <rect x="96" y="85" width="48" height="10" rx="3" fill="#A3E635" stroke="#4D7C0F" stroke-width="1"/>
      <path d="M120 30 L120 146" fill="none" stroke="#0F766E" stroke-width="2.5" stroke-dasharray="5 3"/>
      <path d="M114 140 L120 148 L126 140" fill="none" stroke="#0F766E" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="120" cy="26" r="5" fill="#111827"/>
      <text x="8" y="61" font-size="8" font-weight="800" fill="#374151">footpath</text>
      <text x="8" y="80" font-size="8.5" font-weight="800" fill="#F3F4F6">main road</text>
      <text x="150" y="80" font-size="8.5" font-weight="800" fill="#F3F4F6">zebra</text>
      <text x="150" y="104" font-size="8.5" font-weight="800" fill="#D9F99D">refuge island</text>
      <text x="128" y="160" font-size="9" font-weight="800" fill="#0F766E">across the road</text>
    </svg>` : `<svg viewBox="0 0 240 170" class="w-full max-w-[15rem] sm:w-56 shrink-0 rounded-lg bg-white border border-amber-200" role="img" aria-label="Drawing of a four-way junction seen from above: the same main road with a side street crossing it. Walking along the footpath, you cross the side street on a zebra, while a car turning into the side street waits.">
      ${base}
      <rect x="112" y="0" width="40" height="170" fill="#4B5563"/>
      <rect x="98" y="0" width="14" height="50" fill="#C3C8D0"/><rect x="152" y="0" width="14" height="50" fill="#C3C8D0"/>
      <rect x="98" y="130" width="14" height="40" fill="#C3C8D0"/><rect x="152" y="130" width="14" height="40" fill="#C3C8D0"/>
      <line x1="112" y1="0" x2="112" y2="50" stroke="#9CA3AF" stroke-width="1.2"/><line x1="152" y1="0" x2="152" y2="50" stroke="#9CA3AF" stroke-width="1.2"/>
      <line x1="112" y1="130" x2="112" y2="170" stroke="#9CA3AF" stroke-width="1.2"/><line x1="152" y1="130" x2="152" y2="170" stroke="#9CA3AF" stroke-width="1.2"/>
      ${centreLine(0, 112)}${centreLine(152, 240)}
      <line x1="132" y1="0" x2="132" y2="50" stroke="#FDE68A" stroke-width="1.2" stroke-dasharray="7 5"/>
      <line x1="132" y1="130" x2="132" y2="170" stroke="#FDE68A" stroke-width="1.2" stroke-dasharray="7 5"/>
      ${[0, 1, 2, 3, 4].map(i => `<rect x="${114 + i * 8}" y="51" width="4" height="14" fill="#fff"/>`).join('')}
      <rect x="62" y="71" width="20" height="11" rx="3" fill="#DC2626"/>
      <path d="M84 76 C110 76 120 72 121 36" fill="none" stroke="#DC2626" stroke-width="2" stroke-dasharray="3 2"/>
      <path d="M117 41 L121 34 L125 41" fill="none" stroke="#DC2626" stroke-width="2"/>
      <path d="M10 58 L226 58" fill="none" stroke="#0F766E" stroke-width="2.5" stroke-dasharray="5 3"/>
      <path d="M220 52 L228 58 L220 64" fill="none" stroke="#0F766E" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="8" cy="58" r="5" fill="#111827"/>
      <text x="168" y="104" font-size="8.5" font-weight="800" fill="#F3F4F6">main road</text>
      <text x="156" y="20" font-size="8.5" font-weight="800" fill="#374151">side street</text>
      <text x="170" y="44" font-size="8.5" font-weight="800" fill="#374151">zebra</text>
      <text x="8" y="150" font-size="9" font-weight="800" fill="#0F766E">along the way</text>
    </svg>`;
  const text = across
    ? 'Across the road means getting from one footpath to the other: at a zebra, a signal, or wherever people cross between junctions. On roads wider than two lanes, a refuge island in the middle lets people cross one direction of traffic at a time.'
    : 'Along the way means the side streets, lanes and building entrances you cross while walking along this road, like the side street at this junction. What matters is whether turning drivers slow down and give way to you.';
  return `<details class="mt-2 mb-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2">
      <summary class="cursor-pointer text-xs font-extrabold text-audit-ink list-none flex items-center gap-1.5"><span class="inline-flex w-4 h-4 rounded-full bg-audit-ink text-audit-accent text-[10px] items-center justify-center">?</span>What does this mean?</summary>
      <div class="mt-2 flex flex-col sm:flex-row gap-3 items-start">${svg}<p class="text-xs leading-relaxed text-audit-slate">${escapeHtml(text)}</p></div>
    </details>`;
}

// "What's a desire line?" with a small drawing: the zebra off to one side, and the path people take
// Railings along every kerb of the desire-line drawing: a black double rail with square posts,
// open only where a zebra meets the footpath. Each arm has a zebra set back the same distance.
function desireRailings() {
  const C = '#111827';
  const rail = (x0, y0, x1, y1, ox, oy) => {          // one straight run; (ox, oy) points onto the footpath
    const len = Math.hypot(x1 - x0, y1 - y0); if (len < 4) return '';
    let d = `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="${C}" stroke-width="1.2"/>`
          + `<line x1="${x0 + ox * 3.5}" y1="${y0 + oy * 3.5}" x2="${x1 + ox * 3.5}" y2="${y1 + oy * 3.5}" stroke="${C}" stroke-width="1.2"/>`;
    const n = Math.max(1, Math.round(len / 10));
    for (let k = 0; k <= n; k++) {
      const t = k / n, x = x0 + (x1 - x0) * t + ox * 1.75, y = y0 + (y1 - y0) * t + oy * 1.75;
      d += `<rect x="${(x - 1.6).toFixed(1)}" y="${(y - 1.6).toFixed(1)}" width="3.2" height="3.2" fill="${C}"/>`;
    }
    return d;
  };
  // runs with the zebra openings cut out: along x (horizontal kerb) or along y (vertical kerb)
  const hRun = (a, b, y, oy, gap) => rail(a, y, gap[0], y, 0, oy) + rail(gap[1], y, b, y, 0, oy);
  const vRun = (a, b, x, ox, gap) => rail(x, a, x, gap[0], ox, 0) + rail(x, gap[1], x, b, ox, 0);
  const L = [6, 32], R = [198, 224], T = [0, 26], B = [144, 170];   // the four zebra openings
  return [
    hRun(0, 90, 60, -1, L), hRun(140, 240, 60, -1, R),
    hRun(0, 90, 110, 1, L), hRun(140, 240, 110, 1, R),
    vRun(0, 60, 90, -1, T), vRun(110, 170, 90, -1, B),
    vRun(0, 60, 140, 1, T), vRun(110, 170, 140, 1, B)
  ].join('');
}

function desireLineExplainerHtml(pm) {
  return `<details class="mt-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 group">
      <summary class="cursor-pointer text-xs font-extrabold text-audit-ink list-none flex items-center gap-1.5"><span class="inline-flex w-4 h-4 rounded-full bg-audit-ink text-audit-accent text-[10px] items-center justify-center">?</span>What's a desire line?</summary>
      <div class="mt-2 flex flex-col sm:flex-row gap-3 items-start">
        <svg viewBox="0 0 240 170" class="w-full max-w-[15rem] sm:w-56 shrink-0 rounded-lg bg-white border border-amber-200" role="img" aria-label="Drawing of a four-way intersection: the zebra crossing is set back far from the corner, so people cross straight at the corner instead, along the desire line.">
          <rect x="0" y="0" width="240" height="170" fill="#E5E7EB"/>
          <rect x="0" y="62" width="240" height="46" fill="#4B5563"/>
          <rect x="0" y="52" width="240" height="10" fill="#C3C8D0"/><rect x="0" y="108" width="240" height="10" fill="#C3C8D0"/>
          <rect x="82" y="0" width="10" height="170" fill="#C3C8D0"/><rect x="138" y="0" width="10" height="170" fill="#C3C8D0"/>
          <rect x="0" y="62" width="240" height="46" fill="#4B5563"/>
          <rect x="92" y="0" width="46" height="170" fill="#4B5563"/>
          <g stroke="#9CA3AF" stroke-width="1.2"><line x1="0" y1="62" x2="92" y2="62"/><line x1="138" y1="62" x2="240" y2="62"/><line x1="0" y1="108" x2="92" y2="108"/><line x1="138" y1="108" x2="240" y2="108"/>
          <line x1="92" y1="0" x2="92" y2="62"/><line x1="138" y1="0" x2="138" y2="62"/><line x1="92" y1="108" x2="92" y2="170"/><line x1="138" y1="108" x2="138" y2="170"/></g>
          <line x1="0" y1="85" x2="92" y2="85" stroke="#FDE68A" stroke-width="1.2" stroke-dasharray="7 5"/>
          <line x1="138" y1="85" x2="240" y2="85" stroke="#FDE68A" stroke-width="1.2" stroke-dasharray="7 5"/>
          <line x1="115" y1="0" x2="115" y2="62" stroke="#FDE68A" stroke-width="1.2" stroke-dasharray="7 5"/>
          <line x1="115" y1="108" x2="115" y2="170" stroke="#FDE68A" stroke-width="1.2" stroke-dasharray="7 5"/>
          ${[0, 1, 2, 3, 4].map(i => `<rect x="9" y="${65 + i * 9}" width="20" height="5" fill="#fff"/><rect x="201" y="${65 + i * 9}" width="20" height="5" fill="#fff"/><rect x="${95 + i * 9}" y="3" width="5" height="20" fill="#fff"/><rect x="${95 + i * 9}" y="147" width="5" height="20" fill="#fff"/>`).join('')}
          ${desireRailings()}
          <path d="M150 48 L211 48 L211 120 L150 120" fill="none" stroke="#0F766E" stroke-width="2.5" stroke-linejoin="round"/>
          <path d="M150 48 L150 120" fill="none" stroke="#DC2626" stroke-width="2.5" stroke-dasharray="5 4"/>
          <circle cx="150" cy="42" r="5" fill="#111827"/><circle cx="150" cy="126" r="5" fill="#111827"/>
          <text x="146" y="98" text-anchor="end" font-size="9" font-weight="800" fill="#FECACA">desire line</text>
          <text x="160" y="40" font-size="8.5" font-weight="800" fill="#0F766E">detour to zebra</text>
          <text x="152" y="138" font-size="8" font-weight="700" fill="#111827">railings along kerbs</text>
        </svg>
        <p class="text-xs leading-relaxed text-audit-slate">${escapeHtml(pm.explain)}</p>
      </div>
    </details>`;
}

function jnPartsHtml(pm, s) {
  const ans = (s.parts && s.parts[pm.id]) || {};
  const nTicked = (s.cornerItems || []).length;
  const ticks = pm.id === 'j_corners' ? `<div class="rounded-xl border border-gray-200 p-3 mb-3">
      <div class="flex items-center gap-2">
        <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${nTicked || ans.spread === 'o1' ? 'bg-emerald-600 text-white' : 'bg-audit-ink text-audit-accent'}">${nTicked || ans.spread === 'o1' ? '✓' : '1'}</span>
        <span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">What obstructs the corners?</span>${ans.spread && ans.spread !== 'o1' && !nTicked ? '<span class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5">Still to pick</span>' : ''}
      </div>
      <p class="text-[11px] text-audit-muted mt-1 ml-7">Tick everything you see, or "None of these" if the corners are clear.</p>
      <div class="flex flex-wrap gap-2 mt-2 ml-7">${(() => { const on = !nTicked && ans.spread === 'o1';
        return `<button type="button" role="checkbox" aria-checked="${on}" onclick="jnToggleCornerItem('none')" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition ${on ? 'bg-rose-100 text-rose-800 border-rose-400' : 'bg-white text-rose-700 border-rose-300 hover:bg-rose-50'}"><span class="w-3.5 h-3.5 rounded border-2 ${on ? 'border-rose-500 text-rose-700' : 'border-rose-400'} inline-flex items-center justify-center text-[9px]" aria-hidden="true">${on ? '✓' : ''}</span>None of these</button>`; })()}${JUNCTION_CORNER_ITEMS.map(o => { const on = (s.cornerItems || []).includes(o.id);
        return `<button type="button" role="checkbox" aria-checked="${on}" onclick="jnToggleCornerItem('${o.id}')" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition ${on ? 'bg-audit-ink text-white border-audit-ink' : 'bg-white text-audit-ink border-gray-300 hover:bg-gray-50'}"><span class="w-3.5 h-3.5 rounded border-2 ${on ? 'border-white' : 'border-gray-400'} inline-flex items-center justify-center text-[9px]" aria-hidden="true">${on ? '✓' : ''}</span>${escapeHtml(o.label)}</button>`; }).join('')}</div>
    </div>` : '';
  const shown = pm.parts.filter(pt => jnPartShown(pt, ans, s));
  const answeredCount = shown.filter(pt => ans[pt.id]).length;
  const hiddenNote = pm.id === 'j_distance' && ans.lanes === 'd1' ? '<p class="text-[11px] text-audit-muted mt-2">No refuge island question: a crossing of two lanes or less doesn\'t need one.</p>'
    : pm.id === 'j_ramps' && s.footpaths === 'none' ? '<p class="text-[11px] text-audit-muted mt-2">No kerb ramp or guard rail questions: there are no footpaths here.</p>' : '';
  const html = shown.map((pt, i) => {
    const cur = ans[pt.id];
    const sel = pt.options.find(o => o.id === cur);
    const needed = (answeredCount > 0 || s.showPending) && !cur;
    return `<div class="rounded-xl border ${needed ? 'border-rose-300 bg-rose-50/40' : 'border-gray-200'} p-3 ${i < shown.length - 1 ? 'mb-3' : ''}">
        <div class="mb-2"><div class="flex items-center gap-2">
          <span class="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold ${cur ? 'bg-emerald-600 text-white' : 'bg-audit-ink text-audit-accent'}">${cur ? '✓' : i + (pm.id === 'j_corners' ? 2 : 1)}</span>
          <span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">${escapeHtml(pt.label)}</span>
          ${needed ? '<span class="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5">Still to pick</span>' : ''}
        </div><p class="text-[11px] text-audit-muted mt-1 ml-7">${escapeHtml(pt.sub)}</p>
        ${pt.id === 'desire' && pm.explain ? `<div class="ml-7">${desireLineExplainerHtml(pm)}</div>` : ''}</div>
        <div role="radiogroup" aria-label="${escapeAttr(pt.label)}" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${pt.options.filter(o => !o.showIf || o.showIf(s)).map(o => paramOptionButton({
          on: cur === o.id, disabled: false, onclick: `jnPickPart('${pm.id}', '${pt.id}', '${o.id}')`, score: o.score, title: o.title, hint: o.criteria })).join('')}</div>
        ${sel ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2">${escapeHtml(sel.criteria)}</p>` : ''}
      </div>`;
  }).join('');
  const timing = pm.id === 'j_signal' ? `<div class="rounded-xl border border-gray-200 bg-gray-50 p-3 mt-3">
      <div class="text-xs font-extrabold text-audit-ink mb-2">Timed it? <span class="font-medium text-audit-muted">(optional, in seconds)</span></div>
      <div class="grid grid-cols-2 gap-2">
        <label class="text-[11px] font-semibold text-audit-slate">Wait for the walk signal
          <input type="number" inputmode="numeric" min="0" max="600" value="${escapeAttr(s.timing?.waitSec ?? '')}" oninput="jnTiming('waitSec', this.value)" placeholder="e.g. 75"
            class="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-audit-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-audit-accent"></label>
        <label class="text-[11px] font-semibold text-audit-slate">Walk time (green man)
          <input type="number" inputmode="numeric" min="0" max="600" value="${escapeAttr(s.timing?.greenSec ?? '')}" oninput="jnTiming('greenSec', this.value)" placeholder="e.g. 20"
            class="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-audit-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-audit-accent"></label>
      </div>
      <p class="text-[11px] text-audit-muted mt-2">Saved with the rating; the score comes from the choices above.</p>
    </div>` : '';
  const prompt = shown.length < 2 ? '' : answeredCount === 0 ? `Answer all ${shown.length} parts. The score is their average.` : answeredCount < shown.length ? `${shown.length - answeredCount} more to pick.` : '';
  return ticks + html + hiddenNote + timing + (prompt ? `<p class="text-[11px] text-audit-muted mt-2">${prompt}</p>` : '');
}

function renderJunctionParams() {
  const box = byId('jn-params');
  const s = junctionSession;
  if (!box || !s) return;
  let lastGroup = null;
  box.innerHTML = jnParamsFor(s).map((pm, idx) => {
    const head = pm.group !== lastGroup && JUNCTION_GROUPS[pm.group]
      ? `<h3 class="text-[11px] font-extrabold uppercase tracking-wider text-audit-slate px-1 ${idx ? 'pt-3' : ''}">${escapeHtml(JUNCTION_GROUPS[pm.group])}</h3>` : '';
    lastGroup = pm.group;
    return head + jnCardHtml(pm, idx, s);
  }).join('') + (seasonOf(s.auditDate) !== 'monsoon'
    ? '<p class="text-[11px] text-audit-muted px-1 pt-1">Surface and drainage is rated only in the monsoon (1 Jun – 15 Oct), when water and slippery surfaces matter most.</p>' : '')
    + (['morning', 'afternoon'].includes(s.timingSlot) ? '<p class="text-[11px] text-audit-muted px-1">Lighting is rated on evening and night visits.</p>' : '');
}

function jnCardHtml(pm, idx, s) {
    if (pm.id === 'j_waiting' && s.footpaths === 'none') {
      return `<article id="jn-card-${pm.id}" data-done="1" class="bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3 flex items-center gap-3">
        <span class="w-7 h-7 rounded-full bg-gray-400 text-white flex items-center justify-center shrink-0 text-xs font-extrabold">✓</span>
        <div class="flex-1 min-w-0"><div class="text-sm font-bold text-audit-ink">${escapeHtml(pm.name)} <span class="text-[11px] font-semibold text-audit-muted">${pm.weight}%</span></div>
          <div class="text-xs text-audit-muted">${escapeHtml(JN_NO_FOOTPATH_WAIT)}</div></div>
        <span class="text-base font-extrabold tabular-nums" style="color:${scoreToColorHex(0)}">0</span>
      </article>`;
    }
    const done = Boolean(s.answered[pm.id]);
    const v = s.scores[pm.id];
    const lv = (pm.levels || []).find(l => l.score === (v === undefined ? undefined : v));
    const answerText = jnAnswerText(pm, s);
    const col = hasRecordedScore(v) ? scoreToColorHex(v) : '#9CA3AF';
    if (done && !jnExpanded.has(pm.id)) {
      return `<article id="jn-card-${pm.id}" data-done="1" class="bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3 flex items-center gap-3">
        <span class="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 text-xs font-extrabold">✓</span>
        <div class="flex-1 min-w-0"><div class="text-sm font-bold text-audit-ink">${escapeHtml(pm.name)} <span class="text-[11px] font-semibold text-audit-muted">${pm.weight}%</span></div>
          <div class="text-xs text-audit-muted truncate">${escapeHtml(answerText)}</div></div>
        <span class="text-base font-extrabold tabular-nums" style="color:${col}">${hasRecordedScore(v) ? v : '—'}</span>
        <button type="button" onclick="jnChange('${pm.id}')" class="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-bold text-audit-slate bg-gray-100 hover:bg-gray-200">Change</button>
      </article>`;
    }
    return `<article id="jn-card-${pm.id}" data-done="${done ? '1' : '0'}" class="bg-white rounded-2xl border ${!done && s.showPending ? 'border-rose-300 ring-2 ring-rose-200' : 'border-audit-ink/20'} shadow-xs p-4 sm:p-5">
      <div class="flex items-start gap-3 mb-3">
        <span class="w-7 h-7 rounded-full bg-audit-accent text-audit-ink text-xs font-extrabold flex items-center justify-center shrink-0">${idx + 1}</span>
        <div class="flex-1 min-w-0"><h3 class="text-base font-bold text-audit-ink leading-tight">${escapeHtml(pm.name)} <span class="ml-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-audit-ink text-audit-accent align-middle">${pm.weight}%</span>${!done ? '<span class="inline-block ml-1 text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-full px-2 py-0.5 align-middle">Still to pick</span>' : ''}</h3>
          <p class="text-xs text-audit-muted mt-1">${escapeHtml(pm.hint)}</p>
</div>
      </div>
      ${pm.checklist ? jnAccessHtml(s) : pm.parts ? jnPartsHtml(pm, s) : `<div role="radiogroup" aria-label="${escapeAttr(pm.name)}" class="grid grid-cols-1 sm:grid-cols-2 gap-2">${pm.levels.map(l => paramOptionButton({
        on: done && v === l.score, disabled: false, onclick: `jnPick('${pm.id}', '${l.score === null ? 'null' : l.score}')`, score: l.score, title: l.title, hint: l.criteria
      })).join('')}</div>
      ${done && lv ? `<p class="text-[11px] leading-relaxed text-audit-muted mt-2.5">${escapeHtml(lv.criteria)}</p>` : ''}`}
      <label class="block mt-3"><span class="sr-only">Note</span>
        <input type="text" maxlength="200" value="${escapeAttr(s.notes[pm.id] || '')}" oninput="jnNote('${pm.id}', this.value)" placeholder="Optional note"
          class="w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-audit-ink placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-audit-accent"></label>
    </article>`;
}

function renderJunctionReview() {
  const box = byId('jn-review');
  const s = junctionSession;
  if (!box || !s) return;
  const sc = computeJunctionScore(s);
  const type = (JUNCTION_TYPES.find(t => t.id === s.junctionType) || {}).label || '—';
  const arms = (JUNCTION_ARMS.find(a => a.id === s.arms) || {}).label || '—';
  const slot = (TIMING_SLOTS.find(t => t.id === s.timingSlot) || {}).label || '—';
  const row = (a, b) => `<div class="flex items-baseline justify-between gap-3 py-1.5"><span class="text-xs text-audit-muted">${a}</span><span class="text-sm font-semibold text-audit-ink text-right">${b}</span></div>`;
  box.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div class="lg:col-span-5 space-y-4">
        <div class="bg-white rounded-2xl border-2 shadow-xs px-5 py-4 flex items-center justify-between gap-3" style="border-color:${sc !== null ? scoreToColorHex(sc) : '#E5E7EB'}">
          <div class="min-w-0"><div class="text-[11px] font-extrabold uppercase tracking-wider text-audit-slate">Junction safety</div>
            <div class="text-sm font-semibold text-audit-ink truncate">${escapeHtml(s.junctionName)}</div>
            ${sc !== null ? `<span class="inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold text-white" style="background:${scoreToColorHex(sc)}">${escapeHtml(getScoreBandLabel(sc))}</span>` : ''}</div>
          <div class="text-right shrink-0"><span class="text-4xl font-extrabold tabular-nums" style="color:${sc !== null ? scoreToColorHex(sc) : '#9CA3AF'}">${sc !== null ? sc.toFixed(1) : '—'}</span><span class="text-sm font-semibold text-audit-muted"> / 100</span></div>
        </div>
        <div class="bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3">
          <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">The junction</span><button type="button" onclick="jnGoTo(2)" class="text-xs font-bold text-audit-slate underline">Edit</button></div>
          ${row('Name', escapeHtml(s.junctionName))}${row('Neighbourhood', escapeHtml(canonicalNeighbourhood(s.locality) || '—'))}${row('Date', escapeHtml(formatReportDate(s.auditDate)))}${row('Control', escapeHtml(type))}${row('Roads meeting', escapeHtml(arms))}${row('Footpaths', escapeHtml((JUNCTION_FOOTPATHS.find(f => f.id === s.footpaths) || {}).label || '—'))}${row('Flyover or metro viaduct', escapeHtml((JUNCTION_VIADUCT.find(f => f.id === s.viaduct) || {}).label || '—'))}${row('Time of day', escapeHtml(slot))}
        </div>
      </div>
      <div class="lg:col-span-7 bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3">
        <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">Ratings</span><button type="button" onclick="jnGoTo(3)" class="text-xs font-bold text-audit-slate underline">Edit</button></div>
        <ul class="divide-y divide-gray-100 mt-1">${jnParamsFor(s).map(pm => {
          const v = s.scores[pm.id]; const has = hasRecordedScore(v); const c = has ? scoreToColorHex(v) : '#9CA3AF';
          const ansTxt = jnAnswerText(pm, s);
          return `<li class="py-3"><div class="flex items-baseline justify-between gap-3"><span class="text-sm font-semibold text-audit-ink">${escapeHtml(pm.name)} <span class="text-[11px] font-semibold text-audit-muted">${pm.weight}%</span></span>
            <span class="text-sm font-extrabold tabular-nums" style="color:${c}">${has ? v : '—'}</span></div>
            <div class="mt-1.5 h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full" style="width:${has ? Math.max(2, v) : 0}%;background:${c}"></div></div>
            <div class="mt-1.5 text-xs text-audit-muted">${escapeHtml(ansTxt || 'Not rated')}</div></li>`;
        }).join('')}</ul>
      </div>
      ${junctionIssueSummary([s]).length ? `<div class="lg:col-span-12 bg-white rounded-2xl border border-audit-line shadow-xs px-4 py-3 space-y-2">
        <div class="flex items-center justify-between"><span class="text-xs font-extrabold uppercase tracking-wider text-audit-ink">Problems you saw</span><button type="button" onclick="jnGoTo(3)" class="text-xs font-bold text-audit-slate underline">Edit</button></div>
        ${junctionIssuesHtml([s])}</div>` : ''}
      ${monsoonReviewHtml(s, 'jnGoTo(3)') ? `<div class="lg:col-span-12">${monsoonReviewHtml(s, 'jnGoTo(3)')}</div>` : ''}
    </div>`;
}

async function saveJunctionToSupabase(rec, isEdit = false) {
  if (!isSupabaseReady()) return { ok: false };
  try {
    const row = {
      id: rec.submissionId, junction_id: rec.junctionId, junction_name: rec.junctionName,
      lat: rec.point.lat, lng: rec.point.lng, audit_date: rec.auditDate || null,
      score: computeJunctionScore(rec), ...jnScoreColumns(rec), audit_json: { ...rec, subScores: jnSubScores(rec) }, updated_at: new Date().toISOString()
    };
    if (rec.userId) row.user_id = rec.userId;
    const scoreCols = Object.keys(jnScoreColumns(rec));
    let error = null;
    if (isEdit) {
      const res = await supabaseClient.from('junction_audits').update(row).eq('id', row.id).select('id');
      error = res.error;
      if (!error && Array.isArray(res.data) && res.data.length === 0) {
        if (isAdminUser()) ({ error } = await supabaseClient.from('junction_audits').upsert(row, { onConflict: 'id' }));
        else error = { message: 'This rating is not in the database yet, so it could not be updated.' };
      }
    } else {
      ({ error } = await supabaseClient.from('junction_audits').insert(row));
    }
    // Score columns not added yet (supabase-scores.sql): save without them; audit_json keeps the same numbers
    if (error && /column|schema cache/i.test(String(error.message || '')) && scoreCols.some(c => String(error.message || '').includes(c))) {
      scoreCols.forEach(c => delete row[c]);
      if (isEdit) ({ error } = await supabaseClient.from('junction_audits').update(row).eq('id', row.id));
      else ({ error } = await supabaseClient.from('junction_audits').insert(row));
    }
    if (error) throw error;
    return { ok: true };
  } catch (err) {
    junctionTableMissing = /junction_audits|does not exist|schema cache|relation/i.test(String(err?.message || ''));
    return { ok: false, detail: String(err?.message || '') };
  }
}

let jnSubmitting = false;
async function submitJunctionRating() {
  if (jnSubmitting) return;
  for (let st = 1; st <= 3; st++) if (!jnValidate(st)) { jnGoTo(st); return; }
  {
    const s0 = junctionSession;
    const typedRev = isSignedIn() ? '' : (byId('jn-reviewer')?.value || s0.reviewerName || '');
    if (profanityInRecord({ junctionName: s0.junctionName, reviewerName: typedRev, notes: s0.notes, monsoon: s0.monsoon })) { showBanner(PROFANITY_MSG, 'warn', 7000); return; }
  }
  jnSubmitting = true;
  const btn = byId('jn-submit-btn'); if (btn) { btn.disabled = true; btn.textContent = 'Submitting…'; }
  try {
    const s = junctionSession;
    if (s.isEditing && !(await verifyEditorSession('edit junction ratings'))) { renderJunctionForm(); return; }
    const near = s.junctionId ? null : nearestJunction(s.point);
    const id = s.junctionId || near?.junctionId || (allJunctions.reduce((m, j) => Math.max(m, j.junctionId), 0) + 1);
    if (isSignedIn() && !s.isEditing) s.reviewerName = currentUserDisplayName();
    const typed = String((isSignedIn() ? s.reviewerName : byId('jn-reviewer')?.value) || s.reviewerName || '').trim();
    if (!s.isEditing) {
      const clash = await reviewerNameClash(typed);
      if (clash) {
        renderJunctionForm();
        jnGoTo(Number(byId('jn-reviewer')?.closest('[data-jstep]')?.dataset.jstep) || 4);
        jnFail(reviewerClashMessage(clash), byId('jn-reviewer'));
        return;
      }
    }
    const rec = normalizeJunctionRating({
      ...s, junctionId: id, junctionName: String(s.junctionName).trim(), locality: canonicalNeighbourhood(s.locality),
      monsoon: monsoonApplies(s.auditDate) ? normalizeMonsoon(s.monsoon) : null,
      reviewerName: typed || (s.isEditing ? '' : (isSignedIn() ? currentUserDisplayName() : getEffectiveReviewerName(''))),
      // edits keep the original contributor and date submitted
      userId: s.isEditing ? (s.userId || null) : (currentUserId() || null),
      createdAt: s.isEditing && s.createdAt ? s.createdAt : new Date().toISOString()
    });
    const wasEditing = Boolean(s.isEditing);
    const cloud = await saveJunctionToSupabase(rec, wasEditing);
    if (!cloud.ok) rec.localOnly = true;
    else suggestNeighbourhood(rec.locality);
    junctionRatings = [rec, ...junctionRatings.filter(r => r.submissionId !== rec.submissionId)];
    writeJunctionCache();
    rebuildJunctions();
    renderJunctionLayer();
    junctionSession = blankJunctionSession();
    jnStep = 1; jnDirty = false; jnExpanded = new Set();
    renderJunctionForm();
    if (wasEditing) {
      showBanner(`Saved changes to junction rating ${rec.submissionId}.${cloud.ok ? '' : ' Saved in this browser only.'}`, 'success', 5000);
      switchView('saved');
      return;
    }
    showSubmitSuccess([{ sub: rec, cloudResult: cloud, junction: true }], isSignedIn() ? '' : 'Tip: create a free account to track your contributions.');
  } catch (err) {
    surfaceRuntimeError('Submit junction rating', err);
  } finally {
    jnSubmitting = false;
  }
}

// ---- Submissions: junction ratings ----
let expandedJunctionIds = new Set();
let junctionSubsLimit = 20;
const jnInspectMaps = new Map();

function toggleJunctionInspection(id) {
  const k = String(id || '');
  if (!k) return;
  if (expandedJunctionIds.has(k)) expandedJunctionIds.delete(k); else expandedJunctionIds.add(k);
  renderJunctionSubmissions();
}
function showMoreJunctionSubs() { junctionSubsLimit += 20; renderJunctionSubmissions(); }

function junctionSearchText(r) {
  const type = (JUNCTION_TYPES.find(t => t.id === r.junctionType) || {}).label || '';
  const arms = (JUNCTION_ARMS.find(a => a.id === r.arms) || {}).label || '';
  const slot = (TIMING_SLOTS.find(t => t.id === r.timingSlot) || {}).label || r.timingSlot || '';
  return [r.junctionName, r.reviewerName, r.submissionId, r.junctionId ? `junction #${r.junctionId}` : '', type, arms, slot, r.auditDate].join(' ').toLowerCase();
}

function buildReadOnlyJunctionHtml(r) {
  const id = String(r.submissionId || '');
  const total = computeJunctionScore(r);
  const hasTotal = hasRecordedScore(total);
  const type = (JUNCTION_TYPES.find(t => t.id === r.junctionType) || {}).label || '—';
  const arms = (JUNCTION_ARMS.find(a => a.id === r.arms) || {}).label || '—';
  const slot = (TIMING_SLOTS.find(t => t.id === r.timingSlot) || {}).label || r.timingSlot || '—';
  const pt = r.point && Number.isFinite(Number(r.point.lat)) ? r.point : null;
  const rParams = jnParamsFor(r);
  const ratedCount = rParams.filter(pm => hasRecordedScore(r.scores?.[pm.id])).length;
  const rows = rParams.map(pm => {
    const raw = r.scores?.[pm.id];
    const has = hasRecordedScore(raw);
    const v = has ? Number(raw) : 0;
    const col = has ? scoreToColorHex(v) : '#94A3B8';
    const ansTxt = jnAnswerText(pm, r);
    const note = String(r.notes?.[pm.id] || '').trim();
    return `<li class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-3">
        <div class="min-w-0">
          <div class="text-xs sm:text-sm font-bold text-audit-ink">${escapeHtml(pm.name)} <span class="font-semibold text-audit-muted tabular-nums" title="Parameter weight: ${pm.weight}%">· ${pm.weight}%</span></div>
          <div class="text-[11px] sm:text-xs text-audit-muted mt-0.5">${ansTxt ? escapeHtml(ansTxt) : (has ? '' : 'Not rated')}</div>
          ${note ? `<p class="mt-1.5 pl-2.5 border-l-2 border-audit-accent text-xs text-audit-slate">${escapeHtml(note)}</p>` : ''}
        </div>
        <div class="w-16 sm:w-20 text-right tabular-nums">
          <div class="text-base sm:text-lg font-extrabold leading-none" style="color:${col}">${has ? v : '—'}</div>
          <div class="mt-1.5 h-1 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full" style="width:${has ? Math.max(0, Math.min(100, v)) : 0}%; background-color:${col}"></div></div>
          ${has ? `<div class="mt-1 text-[10px] text-audit-muted">${(v * pm.weight / 100).toFixed(1)} pts</div>` : ''}
        </div>
      </li>`;
  }).join('');
  const issues = junctionIssuesHtml([r]);
  let monsoon = '';
  try { if (r.monsoon && Object.keys(r.monsoon).length) { const m = summarizeMonsoon([r.monsoon]); if (m) monsoon = monsoonStripHtml(m, 'Monsoon conditions'); } } catch (_) {}
  const field = (label, value) => `<div><span class="block text-[10px] font-bold uppercase tracking-wider text-audit-muted">${label}</span><span class="font-semibold text-audit-ink tabular-nums">${value}</span></div>`;
  return `
    <div class="mt-4 pt-4 border-t border-audit-line space-y-4 bg-gray-50/70 rounded-xl p-3.5 sm:p-4" role="region" aria-label="Read-only junction rating">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-audit-ink text-audit-accent">Read-Only Submitted Form</span>
          <span class="text-xs font-bold text-audit-ink tabular-nums">${escapeHtml(id)}</span>
          ${r.junctionId ? `<span class="text-xs text-audit-muted tabular-nums">· Junction #${escapeHtml(r.junctionId)}</span>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-2">
          ${r.localOnly ? '' : flagButtonHtml(id)}
          <button type="button" onclick="downloadJunctionReport(this, '${escapeAttr(id)}')" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-white text-audit-ink border border-audit-ink/20 hover:bg-gray-50 transition"><span>Report card (PDF)</span></button>
          ${r.junctionId ? `<button type="button" onclick="focusJunctionOnMap(${Number(r.junctionId)})" class="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">See on map</button>` : ''}
          <button type="button" onclick="toggleJunctionInspection('${escapeAttr(id)}')" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-200 text-audit-ink hover:bg-gray-300 transition">Close</button>
        </div>
      </div>

      <div class="rounded-xl border border-audit-line bg-white p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        ${field('Junction name', `<span class="font-bold">${escapeHtml(r.junctionName || 'Junction')}</span>`)}
        ${field('Type &amp; arms', `${escapeHtml(type)} · ${escapeHtml(arms)}`)}
        ${field('Audit date &amp; slot', `${escapeHtml(r.auditDate || '—')} · ${escapeHtml(slot)}`)}
        ${field('Safety score', `<span class="font-extrabold text-sm">${hasTotal ? total.toFixed(1) + ' / 100' : '—'}</span>`)}
        ${field('Reviewer', escapeHtml(r.reviewerName || 'Anonymous'))}
        ${field('Location', pt ? `${Number(pt.lat).toFixed(5)}, ${Number(pt.lng).toFixed(5)}` : '—')}
        ${field('Season', escapeHtml((SEASONS.find(se => se.id === seasonOf(r.auditDate)) || {}).label || '—'))}
        ${field('Parameters rated', `${ratedCount} of ${rParams.length}`)}
      </div>

      <div class="rounded-xl border border-audit-line bg-white p-3 space-y-2">
        <span class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">Rated junction</span>
        <div class="inspect-route-map h-56 sm:h-72 w-full rounded-lg overflow-hidden bg-gray-100 border border-gray-200" data-inspect-jmap="${escapeAttr(id)}" aria-label="Map of the rated junction"></div>
      </div>

      ${issues ? `<div class="rounded-2xl border border-audit-line bg-white px-4 py-3 space-y-2"><h4 class="text-xs sm:text-sm font-extrabold text-audit-ink">Problems seen</h4>${issues}</div>` : ''}

      <div class="rounded-2xl border border-audit-line bg-white px-4 py-3">
        <div class="flex items-baseline justify-between gap-2 pb-1 border-b border-audit-line">
          <h4 class="text-xs sm:text-sm font-extrabold text-audit-ink inline-flex items-center">Parameter scores${hintIcon('Each rating is out of 100. Points = rating × weight; together they make this rating\'s junction safety score.')}</h4>
          <span class="text-[11px] text-audit-muted tabular-nums">${ratedCount} of ${rParams.length} rated · out of 100</span>
        </div>
        <ul class="divide-y divide-gray-100">${rows}</ul>
      </div>

      ${monsoon ? `<div class="rounded-2xl border border-audit-line bg-white px-4 py-3">${monsoon}</div>` : ''}

      <div class="rounded-2xl border border-audit-line bg-white px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <span class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted block">Junction Safety Score</span>
          <span class="text-xs text-audit-slate tabular-nums">Weighted across ${ratedCount} of ${rParams.length} scored parameters</span>
        </div>
        <div class="text-lg sm:text-xl font-extrabold tabular-nums" style="color:${hasTotal ? scoreToColorHex(total) : '#6B7280'}">${hasTotal ? `${total.toFixed(1)} <span class="text-xs font-semibold text-audit-muted">/ 100</span>` : '—'}</div>
      </div>
    </div>`;
}

function mountJunctionInspectMaps() {
  jnInspectMaps.forEach(m => { try { m.remove(); } catch (_) {} });
  jnInspectMaps.clear();
  document.querySelectorAll('[data-inspect-jmap]').forEach(el => {
    const r = junctionRatings.find(x => String(x.submissionId) === el.getAttribute('data-inspect-jmap'));
    const pt = r && r.point;
    if (!pt || !Number.isFinite(Number(pt.lat)) || !window.L) {
      el.innerHTML = '<div class="h-full flex items-center justify-center text-xs text-audit-muted">No location recorded for this rating.</div>';
      return;
    }
    try {
      const map = window.L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false });
      window.L.tileLayer(TILE_CONFIGS.street.url, baseTileOptions(TILE_CONFIGS.street)).addTo(map);
      const ll = [Number(pt.lat), Number(pt.lng)];
      const color = scoreToColorHex(computeJunctionScore(r));
      window.L.marker(ll, { icon: window.L.divIcon({ className: '', html: junctionIconHtml(color, false), iconSize: [26, 26], iconAnchor: [13, 13] }), interactive: false }).addTo(map);
      map.setView(ll, 17);
      setTimeout(() => { try { map.invalidateSize(); map.setView(ll, 17); } catch (_) {} }, 60);
      jnInspectMaps.set(el.getAttribute('data-inspect-jmap'), map);
    } catch (_) {}
  });
}

function renderJunctionSubmissions() {
  const box = byId('junction-submissions');
  if (!box) return;
  const all = junctionRatings.slice().sort((a, b) => String(b.createdAt || b.auditDate).localeCompare(String(a.createdAt || a.auditDate)));
  const words = String(byId('saved-search-input')?.value || '').toLowerCase().split(/\s+/).filter(w => w && !w.includes(':'));
  const list = words.length ? all.filter(r => { const t = junctionSearchText(r); return words.every(w => t.includes(w)); }) : all;
  const admin = isAdminUser();
  const editor = canModerate();
  const flagCounts = editor && typeof openFlagCountsByAudit === 'function' ? openFlagCountsByAudit() : new Map();
  const shown = list.filter((r, i) => i < junctionSubsLimit || expandedJunctionIds.has(String(r.submissionId)));
  const remaining = list.length - shown.length;
  const xIcon = '<span class="jn-icon jn-inline" style="--jc:#14181F"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.4 2.4 L7.6 7.6 M7.6 2.4 L2.4 7.6" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/></svg></span>';
  const cards = shown.map(r => {
    const id = String(r.submissionId || '');
    const sc = computeJunctionScore(r);
    const has = hasRecordedScore(sc);
    const open = expandedJunctionIds.has(id);
    const type = (JUNCTION_TYPES.find(t => t.id === r.junctionType) || {}).label || '';
    const arms = (JUNCTION_ARMS.find(a => a.id === r.arms) || {}).label || '';
    const accountChip = r.userId
      ? (r.userId === currentUserId()
        ? '<span class="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">You</span>'
        : '<span class="px-2 py-0.5 rounded-md bg-gray-100 text-audit-slate text-[10px] font-bold">Account</span>')
      : '';
    const nFlags = flagCounts.get(id) || 0;
    const flagChip = nFlags
      ? `<button type="button" onclick="openAdminTab('flags')" class="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">${nFlags} flag${nFlags === 1 ? '' : 's'}</button>`
      : '';
    const oldChip = !isRatingCurrent(r)
      ? '<span class="px-2 py-0.5 rounded-md bg-gray-200 text-audit-slate text-[10px] font-bold" title="Ratings older than two years no longer count towards the map">Over 2 years old · not counted</span>'
      : '';
    const localChip = r.localOnly ? '<span class="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">This browser only</span>' : '';
    const meta = [type, arms].filter(Boolean).join(' · ');
    return `
      <article id="jn-card-${escapeAttr(id)}" class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 transition">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div class="space-y-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-md bg-audit-ink text-audit-accent text-[11px] font-bold tabular-nums">${escapeHtml(id)}</span>
              ${r.junctionId ? `<span class="px-2 py-0.5 rounded-md bg-gray-100 text-audit-slate text-[11px] font-bold tabular-nums">Junction #${escapeHtml(r.junctionId)}</span>` : ''}
              ${accountChip}${flagChip}${oldChip}${localChip}
              <span class="text-sm sm:text-base font-extrabold text-audit-ink truncate">${escapeHtml(r.junctionName || 'Junction')}</span>
              ${meta ? `<span class="text-xs text-audit-muted">${escapeHtml(meta)}</span>` : ''}
            </div>
            <div class="text-xs text-audit-muted tabular-nums">
              ${escapeHtml(r.auditDate || '')} · ${escapeHtml(String(r.timingSlot || '').toUpperCase())} · Reviewer: ${escapeHtml(r.reviewerName || 'Anonymous')}
            </div>
          </div>
          <div class="flex items-center gap-2 flex-wrap shrink-0">
            <div class="text-right mr-1">
              <div class="text-lg font-extrabold tabular-nums" style="color:${has ? scoreToColorHex(sc) : '#14181F'}">${has ? sc.toFixed(1) : '—'}</div>
              <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">${has ? 'Score / 100' : 'Unscored'}</div>
            </div>
            <button type="button" onclick="toggleJunctionInspection('${escapeAttr(id)}')" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-100 text-audit-ink hover:bg-gray-200 transition">${open ? 'Close' : 'Inspect'}</button>
            ${editor ? `<button type="button" onclick="editJunctionRating('${escapeAttr(id)}')" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-audit-accent text-audit-ink hover:bg-audit-accentHover transition">Edit</button>` : ''}
            ${admin ? `<button type="button" onclick="deleteJunctionRating('${escapeAttr(id)}')" class="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition">Delete</button>` : ''}
          </div>
        </div>
        ${open ? buildReadOnlyJunctionHtml(r) : ''}
      </article>`;
  }).join('');
  box.innerHTML = `
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 px-1 pt-2">
        <h3 class="text-sm font-extrabold uppercase tracking-wider text-audit-ink inline-flex items-center gap-2">${xIcon}Junction ratings (${words.length ? `${list.length} of ${all.length}` : all.length})</h3>
        ${junctionTableMissing ? '<span class="text-[11px] text-amber-800">Saved in this browser only: the junction table is not set up in the database yet.</span>' : ''}
      </div>
      ${all.length === 0
        ? '<div class="bg-white rounded-2xl border border-dashed border-gray-300 p-6 text-center text-xs text-audit-muted">No junctions rated yet. Choose "A junction" on Submit rating.</div>'
        : (list.length === 0
          ? '<div class="bg-white rounded-2xl border border-dashed border-gray-300 p-6 text-center text-xs text-audit-muted">No junction ratings match your search.</div>'
          : cards)}
      ${remaining > 0 ? `<div class="flex flex-col items-center gap-1.5">
          <button type="button" onclick="showMoreJunctionSubs()" class="px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-white text-audit-ink border border-audit-line hover:bg-gray-50 shadow-xs transition">Show ${Math.min(20, remaining)} more</button>
          <span class="text-[11px] text-audit-muted tabular-nums">Showing ${shown.length} of ${list.length}</span>
        </div>` : ''}
    </div>`;
  setTimeout(mountJunctionInspectMaps, 0);
}

// Admins: open a junction rating in the form, change it, save it back as the same rating
async function editJunctionRating(id) {
  const session = await verifyEditorSession('edit junction ratings');
  if (!session) return;
  const rec = junctionRatings.find(r => r.submissionId === id);
  if (!rec) return;
  let copy;
  try { copy = structuredClone(rec); } catch (_) { copy = JSON.parse(JSON.stringify(rec)); }
  junctionSession = { ...blankJunctionSession(), ...copy, isEditing: true };
  jnStep = 1; jnDirty = false; jnExpanded = new Set();
  switchAppMode('audit');
  setRateKind('junction');
  if (jnMap) jnMap._sowCentredOn = null;
  renderJunctionForm();
  showBanner(`Editing junction rating ${id}. Save it from the last step.`, 'info', 5000);
}

function cancelJunctionEdit() {
  junctionSession = blankJunctionSession();
  jnStep = 1; jnDirty = false;
  renderJunctionForm();
  switchView('saved');
}

async function deleteJunctionRating(id) {
  const session = await verifyAdminSession('delete junction ratings');
  if (!session) return;
  const ok = await requestUserConfirmation('Delete this junction rating?', 'It is removed from the map and the database. This cannot be undone.', { confirmLabel: 'Delete', cancelLabel: 'Cancel' });
  if (!ok) return;
  try { if (isSupabaseReady()) await supabaseClient.from('junction_audits').delete().eq('id', id); } catch (_) {}
  junctionRatings = junctionRatings.filter(r => r.submissionId !== id);
  writeJunctionCache(); rebuildJunctions(); renderJunctionLayer(); renderJunctionSubmissions();
  showBanner('Junction rating deleted.', 'success', 3000);
}

// ---- Analysis: streets and junctions on separate tabs ----
let analysisTab = 'streets';
let junctionSortKey = 'score-desc';
function setAnalysisTab(tab) { analysisTab = tab === 'junctions' ? 'junctions' : 'streets'; renderAnalyticsView(); }
function setJunctionSort(v) { junctionSortKey = v; renderAnalyticsView(); }




// ---- Analysis, Junctions tab: insight cards ----
function jnLive() { return (allJunctions || []).filter(j => !j.stale && hasRecordedScore(j.median)); }
function jnCurrentRatings(j) { return (j.ratings || []).filter(r => ratingAgeDays(r) <= RATING_MAX_AGE_DAYS); }
function jnLatest(j) { return jnCurrentRatings(j)[0] || null; }
function jnListRow(j, extra) {
  return `<button type="button" onclick="focusJunctionOnMap(${j.junctionId})" class="w-full flex items-center justify-between gap-2 text-xs py-1.5 border-b border-gray-100 last:border-b-0 text-left hover:bg-gray-50">
      <span class="min-w-0"><span class="block font-bold text-audit-ink truncate">${escapeHtml(j.name)}</span>${extra ? `<span class="block text-[11px] text-audit-muted truncate">${escapeHtml(extra)}</span>` : ''}</span>
      <span class="font-extrabold tabular-nums shrink-0" style="color:${scoreToColorHex(j.median)}">${j.median.toFixed(1)}</span></button>`;
}
function jnBarRow(label, value, sub) {
  const has = hasRecordedScore(value);
  return `<div class="space-y-1"><div class="flex items-center justify-between gap-2 text-xs"><span class="min-w-0 truncate"><span class="font-bold text-audit-ink">${escapeHtml(label)}</span>${sub ? ` <span class="text-[11px] text-audit-muted">${sub}</span>` : ''}</span>
      <span class="font-extrabold tabular-nums shrink-0" style="color:${has ? scoreToColorHex(value) : '#94A3B8'}">${has ? Number(value).toFixed(1) : '—'}</span></div>
      <div class="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full" style="width:${has ? value : 0}%;background:${has ? scoreToColorHex(value) : '#CBD5E1'}"></div></div></div>`;
}
const jnCountText = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// A list of junctions, the first few shown and the rest behind "Show more"
function jnShortList(items, empty) {
  if (!items.length) return `<p class="text-xs text-audit-muted">${empty}</p>`;
  const head = items.slice(0, 5).join(''), rest = items.slice(5);
  return `<div>${head}</div>${rest.length ? `<details class="text-xs mt-1"><summary class="cursor-pointer font-bold text-audit-slate underline">Show ${rest.length} more</summary><div>${rest.join('')}</div></details>` : ''}`;
}

function junctionInsightsHtml(cardShell, waitingMsg) {
  const live = jnLive();
  if (!live.length) return { top: '', bottom: '' };
  const ratings = live.flatMap(jnCurrentRatings);
  const grid = (a, b) => `<div class="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">${a}${b}</div>`;

  // 1. Biggest gaps: the weakest and strongest questions across the city
  const qs = JUNCTION_PARAMETERS.map(pm => {
    const vals = live.map(j => j.paramMedians[pm.id]).filter(v => hasRecordedScore(v));
    return { pm, n: vals.length, m: vals.length ? computeMedian(vals) : null };
  }).filter(q => q.n > 0).sort((a, b) => a.m - b.m);
  const gapsHtml = cardShell('Biggest gaps', 'Which questions junctions do worst and best on',
    qs.length < 2 ? waitingMsg('Shows once a few questions are rated.') : `
      <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mb-1">Weakest</div>
      <div class="space-y-2.5">${qs.slice(0, 3).map(q => jnBarRow(q.pm.name, q.m, `<span>${jnCountText(q.n, 'junction', 'junctions')}</span>`)).join('')}</div>
      <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mt-4 mb-1">Strongest</div>
      <div class="space-y-2.5">${qs.slice(-3).reverse().map(q => jnBarRow(q.pm.name, q.m, `<span>${jnCountText(q.n, 'junction', 'junctions')}</span>`)).join('')}</div>`,
    'Median of each question across junctions with a current rating.');

  // 6. By traffic control
  const byType = JUNCTION_TYPES.map(t => {
    const js = live.filter(j => j.junctionType === t.id);
    return { t, n: js.length, m: js.length ? computeMedian(js.map(j => j.median)) : null };
  });
  const typeHtml = cardShell('By traffic control', 'Are signalised junctions safer to cross?',
    `<div class="space-y-3">${byType.map(x => jnBarRow(x.t.label, x.m, `<span>${jnCountText(x.n, 'junction', 'junctions')}</span>`)).join('')}</div>`,
    'Median junction score for each kind of traffic control. Signal and vehicle-slowing questions differ, so compare the overall scores, not single questions.');

  // 10. Time of day and seasons (every current rating, by when it was made)
  const ratingScore = r => computeJunctionScore(r);
  const med = list => { const v = list.map(ratingScore).filter(x => hasRecordedScore(x)); return { n: v.length, m: v.length ? computeMedian(v) : null }; };
  const slotRows = TIMING_SLOTS.map(sl => { const x = med(ratings.filter(r => r.timingSlot === sl.id)); return jnBarRow(sl.label, x.m, `<span>${jnCountText(x.n, 'rating', 'ratings')}</span>`); }).join('');
  const seasonRows = SEASONS.map(se => { const x = med(ratings.filter(r => seasonOf(r.auditDate) === se.id)); return jnBarRow(se.label, x.m, `<span>${jnCountText(x.n, 'rating', 'ratings')}</span>`); }).join('');
  const whenHtml = cardShell('Time of day and seasons', 'Are junctions worse at night or in the monsoon?',
    `<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div><div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mb-1">Time of day</div><div class="space-y-2.5">${slotRows}</div></div>
        <div><div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mb-1">Season</div><div class="space-y-2.5">${seasonRows}</div></div>
      </div>`, 'Median score of the ratings made at each time of day and in each season.');

  // 9. Signals in numbers
  const sigRatings = ratings.filter(r => r.junctionType === 'signal');
  const waits = sigRatings.map(r => r.timing?.waitSec).filter(v => hasRecordedScore(v)).map(Number);
  const walks = sigRatings.map(r => r.timing?.greenSec).filter(v => hasRecordedScore(v)).map(Number);
  const longWait = sigRatings.filter(r => ['w3', 'w4', 'w0'].includes(r.parts?.j_signal?.wait) || Number(r.timing?.waitSec) > 60).length;
  const shortWalk = sigRatings.filter(r => ['g3', 'g0'].includes(r.parts?.j_signal?.green)).length;
  const stat = (label, value, sub) => `<div class="rounded-xl border border-audit-line bg-gray-50/70 p-3"><div class="text-[10px] font-extrabold uppercase tracking-wider text-audit-muted">${label}</div><div class="text-xl font-extrabold text-audit-ink tabular-nums">${value}</div><div class="text-[11px] text-audit-muted">${sub}</div></div>`;
  const signalsHtml = cardShell('Signals in numbers', 'How long people wait, and whether they get time to cross',
    !sigRatings.length ? waitingMsg('Shows once signalised junctions are rated.') : `
      <div class="grid grid-cols-2 gap-2.5">
        ${stat('Median wait', waits.length ? `${Math.round(computeMedian(waits))} s` : '—', `<span>${jnCountText(waits.length, 'timed rating', 'timed ratings')}</span>`)}
        ${stat('Median walk time', walks.length ? `${Math.round(computeMedian(walks))} s` : '—', `<span>${jnCountText(walks.length, 'timed rating', 'timed ratings')}</span>`)}
        ${stat('Wait over 60 s', `${longWait} / ${sigRatings.length}`, '<span>signalised ratings</span>')}
        ${stat('Too little time to cross', `${shortWalk} / ${sigRatings.length}`, '<span>signalised ratings</span>')}
      </div>`, 'Seconds come from the optional "Timed it?" boxes; the other two use the answers to Waiting time and Time to cross.');

  // Flyovers and metro viaducts: with vs without
  const vGroups = [
    { label: 'No flyover or viaduct', js: live.filter(j => j.viaduct === 'none') },
    { label: 'Flyover', js: live.filter(j => j.viaduct === 'flyover' || j.viaduct === 'both') },
    { label: 'Metro viaduct', js: live.filter(j => j.viaduct === 'metro' || j.viaduct === 'both') }
  ];
  const wideCorners = live.filter(j => { const v = jnLatest(j)?.scores?.j_turning; return hasRecordedScore(v) && v <= 30; });
  const viaductHtml = cardShell('Flyovers, viaducts and corners', 'How flyovers, metro viaducts and wide corners affect crossing',
    `<div class="space-y-3">${vGroups.map(g => jnBarRow(g.label, g.js.length ? computeMedian(g.js.map(j => j.median)) : null, `<span>${jnCountText(g.js.length, 'junction', 'junctions')}</span>`)).join('')}</div>
     <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mt-4 mb-1">Wide, sweeping corners</div>
     ${jnShortList(wideCorners.sort((a, b) => a.median - b.median).map(j => jnListRow(j, (JUNCTION_VIADUCT.find(v => v.id === j.viaduct && v.id !== 'none') || {}).label || '')), 'No junction rated with wide corners yet.')}`,
    'Median junction score with and without a flyover or metro viaduct, and junctions whose latest rating found wide, sweeping corners that stretch the crossings.');

  // 2. Problems seen
  const probs = junctionIssueSummary(ratings);
  const problemsHtml = cardShell('Problems seen', 'What raters saw happening at junctions',
    !probs.length ? `<p class="text-xs text-audit-muted">No problems reported yet.</p>` :
      `<div class="space-y-3">${probs.map(p => `<div class="space-y-1"><div class="flex items-center justify-between gap-2 text-xs"><span class="font-bold text-audit-ink">${escapeHtml(p.label)}</span><span class="font-extrabold tabular-nums">${p.count} / ${p.of}</span></div>
        <div class="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full bg-rose-600" style="width:${(p.count / p.of) * 100}%"></div></div></div>`).join('')}</div>`,
    'Share of current junction ratings that reported each problem.');

  // 3. Junctions that need signals (latest rating said so)
  const needSignals = live.filter(j => JUNCTION_UNSIGNALISED.includes(j.junctionType) && jnLatest(j)?.parts?.j_calming?.needs === 'n0');
  const busySignals = live.filter(j => JUNCTION_UNSIGNALISED.includes(j.junctionType) && jnLatest(j)?.parts?.j_calming?.needs === 'n2');
  const needsHtml = cardShell('Junctions that need signals', 'Unsignalised junctions too big or busy to cross safely',
    jnShortList(needSignals.sort((a, b) => a.median - b.median).map(j => jnListRow(j, [canonicalNeighbourhood(j.locality), (JUNCTION_TYPES.find(t => t.id === j.junctionType) || {}).label].filter(Boolean).join(' · '))), 'No junction rated as needing signals yet.')
    + (busySignals.length ? `<p class="text-[11px] text-audit-muted mt-2"><span>${jnCountText(busySignals.length, 'more junction needs', 'more junctions need')}</span> <span>signals or a warden at busy times.</span></p>` : ''),
    'From the latest rating\'s answer to "Does it need signals?".');

  // 4. Unsafe refuges
  const refugeOf = j => jnLatest(j)?.parts?.j_distance?.refuge;
  const refugeGroups = [
    { ids: ['f0'], label: 'No refuge on wide crossings' },
    { ids: ['f4'], label: 'Informal refuge, open to U-turns' },
    { ids: ['f3'], label: 'Planted, fenced or taken over' }
  ].map(g => ({ ...g, js: live.filter(j => g.ids.includes(refugeOf(j))) }));
  const wide = live.filter(j => refugeOf(j)).length;
  const refugeHtml = cardShell('Unsafe refuges', 'Wide junctions with nowhere safe to wait in the middle',
    !wide ? waitingMsg('Shows once wide junctions are rated.') : `
      <div class="space-y-3">${refugeGroups.map(g => `<div class="space-y-1"><div class="flex items-center justify-between gap-2 text-xs"><span class="font-bold text-audit-ink">${escapeHtml(g.label)}</span><span class="font-extrabold tabular-nums">${g.js.length} / ${wide}</span></div>
        <div class="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full bg-amber-500" style="width:${(g.js.length / wide) * 100}%"></div></div></div>`).join('')}</div>
      ${(() => { const rated = live.map(jnLatest).filter(r => r && r.answered?.j_access && ['f1', 'f2', 'f4'].includes(r.parts?.j_distance?.refuge));
        const n = rated.filter(r => !(r.accessItems || []).includes('refuge')).length, of = rated.length;
        return of ? `<div class="space-y-1 mt-3"><div class="flex items-center justify-between gap-2 text-xs"><span class="font-bold text-audit-ink">Refuges a wheelchair can't get onto</span><span class="font-extrabold tabular-nums">${n} / ${of}</span></div>
        <div class="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full bg-amber-500" style="width:${(n / of) * 100}%"></div></div></div>` : ''; })()}
      <div class="mt-3">${jnShortList(refugeGroups.flatMap(g => g.js.map(j => ({ j, label: g.label }))).sort((a, b) => a.j.median - b.j.median).map(x => jnListRow(x.j, x.label)), '')}</div>`,
    'Out of junctions with a crossing wider than two lanes, from each one\'s latest rating.');

  // 5. Free left turns
  const slip = live.filter(j => j.paramMedians.j_turning === 0);
  const fast = live.filter(j => hasRecordedScore(j.paramMedians.j_turning) && j.paramMedians.j_turning > 0 && j.paramMedians.j_turning <= 35);
  const slipHtml = cardShell('Free left turns', 'Junctions where turning vehicles cut through fast',
    jnShortList(slip.concat(fast).map(j => jnListRow(j, j.paramMedians.j_turning === 0 ? 'Free left slip lanes or huge corners' : 'Wide, sweeping corners, fast turns')), 'No junction rated with fast turns or slip lanes yet.'),
    'From "Corners and turning speed": slip lanes and huge corners first, then wide corners with fast turns.');

  // 12. Streets and junctions by neighbourhood
  const roadsBy = new Map();
  (allSegments || []).filter(sg => hasRecordedScore(sg.overallMedian)).forEach(sg => {
    const n = canonicalNeighbourhood(sg.locality); if (!n) return;
    if (!roadsBy.has(n)) roadsBy.set(n, []); roadsBy.get(n).push(Number(sg.overallMedian));
  });
  const jnBy = new Map();
  live.forEach(j => { const n = canonicalNeighbourhood(j.locality); if (!n) return; if (!jnBy.has(n)) jnBy.set(n, []); jnBy.get(n).push(j.median); });
  const nbNames = Array.from(new Set([...roadsBy.keys(), ...jnBy.keys()])).filter(n => roadsBy.has(n) && jnBy.has(n));
  const nbRows = nbNames.map(n => ({ n, s: computeMedian(roadsBy.get(n)), sc: roadsBy.get(n).length, j: computeMedian(jnBy.get(n)), jc: jnBy.get(n).length }))
    .sort((a, b) => (a.j - a.s) - (b.j - b.s));
  const cell = v => `<span class="font-extrabold tabular-nums" style="color:${scoreToColorHex(v)}">${v.toFixed(1)}</span>`;
  const bothHtml = cardShell('Streets and junctions', 'Each neighbourhood\'s walking score next to its junction safety',
    !nbRows.length ? waitingMsg('Shows once a neighbourhood has both rated roads and rated junctions.') : `
      <div class="overflow-x-auto"><table class="w-full text-xs">
        <thead><tr class="text-[11px] uppercase tracking-wider text-audit-muted"><th class="text-left font-bold py-1">Neighbourhood</th><th class="text-right font-bold py-1">Streets</th><th class="text-right font-bold py-1">Junctions</th><th class="text-right font-bold py-1">Gap</th></tr></thead>
        <tbody>${nbRows.map(r => `<tr class="border-t border-gray-100"><td class="py-1.5 font-bold text-audit-ink">${escapeHtml(r.n)}</td>
          <td class="py-1.5 text-right">${cell(r.s)} <span class="text-[10px] text-audit-muted">(${r.sc})</span></td>
          <td class="py-1.5 text-right">${cell(r.j)} <span class="text-[10px] text-audit-muted">(${r.jc})</span></td>
          <td class="py-1.5 text-right font-extrabold tabular-nums ${r.j - r.s < -10 ? 'text-rose-700' : r.j - r.s > 10 ? 'text-emerald-700' : 'text-audit-slate'}">${r.j - r.s > 0 ? '+' : ''}${(r.j - r.s).toFixed(1)}</td></tr>`).join('')}</tbody>
      </table></div>`,
    'Medians, with the number of roads and junctions in brackets. Gap is junctions minus streets: neighbourhoods whose junctions lag their streets come first.');

  // 13. Mismatches: a junction much worse (or better) than the rated roads around it
  const near = j => {
    const p = toXY(j.point), vals = [];
    (allSegments || []).forEach(sg => {
      if (!hasRecordedScore(sg.overallMedian)) return;
      if (segmentLines(sg).some(l => distToLineXY(p, l.map(toXY)) <= 60)) vals.push(Number(sg.overallMedian));
    });
    return vals;
  };
  const mm = live.map(j => { const v = near(j); return v.length ? { j, roads: computeMedian(v), n: v.length } : null; }).filter(Boolean);
  const worse = mm.filter(x => x.roads - x.j.median >= 20).sort((a, b) => (b.roads - b.j.median) - (a.roads - a.j.median));
  const better = mm.filter(x => x.j.median - x.roads >= 20).sort((a, b) => (b.j.median - b.roads) - (a.j.median - a.roads));
  const mmRow = x => jnListRow(x.j, `Roads around it: ${x.roads.toFixed(1)} (${x.n})`);
  const mismatchHtml = cardShell('Mismatches', 'Good streets meeting at a dangerous junction, and the other way round',
    !mm.length ? waitingMsg('Shows once rated junctions sit on rated roads.') : `
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div><div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mb-1">Junction worse than its streets</div>${jnShortList(worse.map(mmRow), 'None found.')}</div>
        <div><div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mb-1">Junction better than its streets</div>${jnShortList(better.map(mmRow), 'None found.')}</div>
      </div>`,
    'Compares each junction with the median of the rated roads that pass within 60 m of it; listed when they differ by 20 points or more. A good street with a bad junction is often a quick fix.');

  return {
    top: [grid(gapsHtml, typeHtml), grid(whenHtml, signalsHtml), grid(problemsHtml, needsHtml), grid(refugeHtml, slipHtml), viaductHtml].join('\n'),
    bottom: grid(bothHtml, mismatchHtml)
  };
}

// Neighbourhoods by junction safety: median of their junctions' scores, safest first
function junctionNeighbourhoodHtml(cardShell, waitingMsg) {
  const MIN = 3;
  const live = (allJunctions || []).filter(j => !j.stale && hasRecordedScore(j.median));
  if (!live.length) return '';
  const by = new Map();
  let none = 0;
  live.forEach(j => {
    const name = canonicalNeighbourhood(j.locality);
    if (!name) { none += 1; return; }
    if (!by.has(name)) by.set(name, []);
    by.get(name).push(j);
  });
  const stats = Array.from(by.entries()).map(([name, js]) => {
    const best = js.slice().sort((a, b) => b.median - a.median)[0];
    return { name, n: js.length, median: computeMedian(js.map(j => j.median)), best };
  }).sort((a, b) => (b.n >= MIN) - (a.n >= MIN) || b.median - a.median || b.n - a.n);
  const row = (st, i) => `<div class="space-y-1">
      <div class="flex items-center justify-between gap-2 text-xs">
        <span class="min-w-0 truncate"><span class="font-bold text-audit-ink">${i === 0 && st.n >= MIN ? '★ ' : ''}${escapeHtml(st.name)}</span>
          <span class="text-[11px] text-audit-muted ml-1.5">${st.n} ${st.n === 1 ? 'junction' : 'junctions'}${st.n < MIN ? ' · early data' : ''}</span></span>
        <span class="font-extrabold tabular-nums shrink-0" style="color:${scoreToColorHex(st.median)}">${st.median.toFixed(1)}</span></div>
      <div class="w-full h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full" style="width:${st.median}%;background:${scoreToColorHex(st.median)}"></div></div>
      <button type="button" onclick="focusJunctionOnMap(${st.best.junctionId})" class="text-[11px] text-audit-muted hover:underline text-left"><span>Safest here:</span> <span>${escapeHtml(st.best.name)}</span> <span>(${st.best.median.toFixed(1)})</span></button>
    </div>`;
  const shown = stats.slice(0, 8), rest = stats.slice(8);
  return cardShell('Neighbourhoods', 'Which neighbourhoods have the safest junctions',
    !stats.length
      ? waitingMsg('Shows once junctions are rated with a neighbourhood.')
      : `<div class="space-y-3">${shown.map(row).join('')}</div>
         ${rest.length ? `<details class="text-xs"><summary class="cursor-pointer font-bold text-audit-slate underline">Show ${rest.length} more</summary><div class="space-y-3 mt-3">${rest.map((st, i) => row(st, i + 8)).join('')}</div></details>` : ''}
         <p class="text-[11px] text-audit-muted"><span>Median of junction scores.</span> <span>Neighbourhoods with fewer than ${MIN} junctions are marked early data and listed after the rest.</span>${none ? ` <span>${none} rated junction(s) have no neighbourhood.</span>` : ''}</p>`);
}

// Every junction with a current score, sorted like the road ranking
function junctionRankingHtml() {
  const live = (allJunctions || []).filter(j => !j.stale && hasRecordedScore(j.median));
  if (!live.length) return '';
  const cmp = {
    'score-desc': (a, b) => b.median - a.median,
    'score-asc': (a, b) => a.median - b.median,
    'ratings-desc': (a, b) => b.ratingCount - a.ratingCount || b.median - a.median,
    'name-asc': (a, b) => String(a.name).localeCompare(String(b.name))
  }[junctionSortKey] || ((a, b) => b.median - a.median);
  const rows = live.slice().sort(cmp).map((j, i) => {
    const type = (JUNCTION_TYPES.find(t => t.id === j.junctionType) || {}).label || '';
    const meta = [canonicalNeighbourhood(j.locality), type].filter(Boolean).join(' · ');
    return `<button type="button" onclick="focusJunctionOnMap(${j.junctionId})" class="w-full grid grid-cols-[2rem_1fr_auto] items-center gap-2 px-2 py-2 text-left border-b border-gray-100 last:border-b-0 hover:bg-gray-50">
        <span class="text-xs font-bold text-audit-muted tabular-nums">${i + 1}</span>
        <span class="min-w-0"><span class="block text-sm font-bold text-audit-ink truncate">${escapeHtml(j.name)}</span>
          <span class="block text-[11px] text-audit-muted truncate">${escapeHtml(meta)}${meta ? ' · ' : ''}${j.ratingCount} ${j.ratingCount === 1 ? 'rating' : 'ratings'}</span></span>
        <span class="text-sm font-extrabold tabular-nums" style="color:${scoreToColorHex(j.median)}">${j.median.toFixed(1)}</span></button>`;
  }).join('');
  return `<div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-3">
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Junction ranking</span>
          <h3 class="text-sm sm:text-base font-bold text-audit-ink">Which junctions are safest and least safe to cross</h3>
        </div>
        <select aria-label="Sort junctions" onchange="setJunctionSort(this.value)"
          class="rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-xs font-bold text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent">
          <option value="score-desc" ${junctionSortKey === 'score-desc' ? 'selected' : ''}>Highest Score First</option>
          <option value="score-asc" ${junctionSortKey === 'score-asc' ? 'selected' : ''}>Lowest Score First</option>
          <option value="ratings-desc" ${junctionSortKey === 'ratings-desc' ? 'selected' : ''}>Most Ratings</option>
          <option value="name-asc" ${junctionSortKey === 'name-asc' ? 'selected' : ''}>Junction Name (A–Z)</option>
        </select>
      </div>
      <div>${rows}</div>
    </div>`;
}

// ---- Analysis: junction card ----
function junctionAnalysisHtml(cardShell, waitingMsg) {
  const live = allJunctions.filter(j => !j.stale && hasRecordedScore(j.median));
  if (!live.length) return cardShell('Junctions', 'How safe junctions are to cross', waitingMsg('Shows once junctions are rated. Choose "A junction" on Submit rating.'),
    'Junction ratings are kept separate from streets: the city walkability score uses streets only.');
  const cityMed = computeMedian(live.map(j => j.median));
  const sorted = live.slice().sort((a, b) => a.median - b.median);
  const row = j => `<button type="button" onclick="focusJunctionOnMap(${j.junctionId})" class="w-full flex items-center justify-between gap-2 text-xs py-1.5 border-b border-gray-100 last:border-b-0 text-left hover:bg-gray-50">
      <span class="min-w-0 truncate"><span class="font-bold text-audit-ink">${escapeHtml(j.name)}</span><span class="text-[11px] text-audit-muted ml-1.5">${j.ratingCount} rating${j.ratingCount === 1 ? '' : 's'}</span></span>
      <span class="font-extrabold tabular-nums shrink-0" style="color:${scoreToColorHex(j.median)}">${j.median.toFixed(1)}</span></button>`;
  const params = JUNCTION_PARAMETERS.map(pm => {
    const vals = live.map(j => j.paramMedians[pm.id]).filter(v => hasRecordedScore(v));
    const m = vals.length ? computeMedian(vals) : null;
    return `<div class="space-y-1"><div class="flex items-center justify-between text-xs"><span class="font-semibold text-audit-ink truncate">${escapeHtml(pm.name)}</span>
      <span class="font-extrabold tabular-nums" style="color:${m !== null ? scoreToColorHex(m) : '#94A3B8'}">${m !== null ? m.toFixed(1) : '—'}</span></div>
      <div class="w-full h-1.5 rounded-full bg-gray-100 overflow-hidden"><div class="h-full rounded-full" style="width:${m !== null ? m : 0}%;background:${m !== null ? scoreToColorHex(m) : '#CBD5E1'}"></div></div></div>`;
  }).join('');
  return cardShell('Junctions', 'How safe junctions are to cross', `
    <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div class="space-y-1">
        <div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted">City junction safety</div>
        <div class="text-3xl font-extrabold tabular-nums" style="color:${scoreToColorHex(cityMed)}">${cityMed.toFixed(1)} <span class="text-xs font-semibold text-audit-muted">/ 100</span></div>
        <div class="text-[11px] text-audit-muted">Median of ${live.length} junction${live.length === 1 ? '' : 's'}. Kept separate from the street score.</div>
      </div>
      <div><div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mb-1">Least safe</div>${sorted.slice(0, 3).map(row).join('')}
        ${sorted.length > 3 ? `<div class="text-[11px] font-bold uppercase tracking-wider text-audit-muted mt-3 mb-1">Safest</div>${sorted.slice(-3).reverse().map(row).join('')}` : ''}</div>
      <div class="space-y-2">${params}</div>
    </div>`, 'Each junction\'s score is the median of its ratings from the last two years. Junction ratings are kept separate from streets: the city walkability score uses streets only.');
}

// ---- Junction report card (PDF) ----
async function buildJunctionReportPdf(submissionId) {
  const JsPdf = await loadJsPdf();
  const rec = junctionRatings.find(r => r.submissionId === String(submissionId || '').trim());
  if (!rec) throw new Error('This junction rating could not be found.');
  const junction = allJunctions.find(j => j.junctionId === Number(rec.junctionId)) || null;
  const score = computeJunctionScore(rec);
  const hasScore = hasRecordedScore(score);
  const scoreRgb = hexToRgbArray(scoreToColorHex(score));
  const type = (JUNCTION_TYPES.find(t => t.id === rec.junctionType) || {}).label || '-';
  const arms = (JUNCTION_ARMS.find(a => a.id === rec.arms) || {}).label || '-';
  const slotLabel = TIMING_SLOTS.find(s => s.id === rec.timingSlot)?.label || '-';
  const reviewer = getEffectiveReviewerName(rec.reviewerName);
  const off = 0.0008;
  const mapImg = await renderReportMapImage([rec.point], scoreToColorHex(score), 1000, 470, {
    junction: true, fitPts: [{ lat: rec.point.lat - off, lng: rec.point.lng - off }, { lat: rec.point.lat + off, lng: rec.point.lng + off }]
  });
  const current = junction ? junction.ratings.filter(r => ratingAgeDays(r) <= RATING_MAX_AGE_DAYS) : [rec];
  const scored = current.map(r => ({ r, s: computeJunctionScore(r) })).filter(x => hasRecordedScore(x.s));
  const issues = junctionIssueSummary([rec]).map(i => i.label);
  const seasonLabel = (SEASONS.find(se => se.id === seasonOf(rec.auditDate)) || {}).label || '-';
  const all = (junction ? junction.ratings : [rec]).slice().sort((x, z) => String(z.auditDate || '').localeCompare(String(x.auditDate || '')));
  const R = {
    docTitle: `Junction Safety Report Card - ${pdfSafeText(rec.junctionName)}`,
    subject: String(rec.submissionId),
    kicker: 'Junction Safety Report Card',
    name: rec.junctionName || 'Junction',
    subline: `Rated ${formatReportDate(rec.auditDate)}  ·  ${slotLabel}  ·  Reviewer: ${reviewer}`,
    // type, roads and problems are labelled in the details box, so the header shows only the neighbourhood
    chips: [canonicalNeighbourhood(rec.locality)].filter(Boolean),
    score, bandWord: 'junction safety',
    mapImg, mapTitle: 'Location', mapCaption: `${rec.point.lat.toFixed(5)}, ${rec.point.lng.toFixed(5)}`,
    details: [['Junction', `#${rec.junctionId ?? '-'}`], ['Neighbourhood', canonicalNeighbourhood(rec.locality) || '-'], ['Type', type], ['Roads meeting', arms], ['Footpaths', (JUNCTION_FOOTPATHS.find(f => f.id === rec.footpaths) || {}).label || '-'], ['Flyover or viaduct', (JUNCTION_VIADUCT.find(f => f.id === rec.viaduct) || {}).label || '-'], ['Season', seasonLabel]],
    problems: issues.length ? issues.join(', ') : '',
    median: { label: 'Junction median', value: junction && hasRecordedScore(junction.median) ? junction.median : null, sub: `${junction ? junction.ratingCount : 1} rating(s) in the last two years, by time of day:` },
    slots: TIMING_SLOTS.map(sl => { const v = scored.filter(x => x.r.timingSlot === sl.id).map(x => x.s); return { label: sl.label, value: v.length ? computeMedian(v) : null, current: sl.id === rec.timingSlot }; }),
    paramsTitle: 'Parameter breakdown',
    params: jnParamsFor(rec).map(pm => {
      const v = rec.scores[pm.id]; const ok = hasRecordedScore(v);
      const ansTxt = jnAnswerText(pm, rec);
      return { name: pm.name, weight: pm.weight, score: ok ? Number(v) : null, level: ansTxt || (ok ? '' : 'Not rated or could not be judged'),
        note: String(rec.notes?.[pm.id] || '').trim(), right: ok ? `+${((Number(v) * pm.weight) / 100).toFixed(1)} pts` : 'left out' };
    }),
    monsoon: monsoonApplies(rec.auditDate) ? monsoonReportLine(rec.monsoon) : null,
    others: all.length > 1 ? { title: `All ratings of this junction (${all.length})`, rows: all.map(r => ({ id: r.submissionId, date: formatReportDate(r.auditDate), slot: (TIMING_SLOTS.find(t => t.id === r.timingSlot) || {}).label || '-', reviewer: getEffectiveReviewerName(r.reviewerName), score: computeJunctionScore(r), current: r.submissionId === rec.submissionId })) } : null,
    method: `Junction scores use ${jnParamsFor(rec).length} parameters (signal questions for signalised junctions, vehicle-slowing questions for the rest; surface and drainage only in the monsoon); a question or part that could not be judged is left out and the rest are rescaled. A junction's score on the map is the median of its ratings from the last two years, kept separate from the street walkability score. Bands: Good 70-100, Moderate 40-69.9, Poor below 40.`,
    fileName: `Junction-Safety-Report-Card_${(pdfSafeText(rec.junctionName || 'junction').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'junction')}_${String(rec.submissionId).replace(/[^A-Za-z0-9_-]+/g, '')}.pdf`
  };
  return renderOnePageReport(JsPdf, R, renderReportLogoPng());
}

async function downloadJunctionReport(btn, id) {
  const label = btn?.querySelector('span') || btn;
  const old = label ? label.textContent : '';
  if (label) label.textContent = 'Preparing PDF…';
  if (btn) btn.disabled = true;
  try { const doc = await buildJunctionReportPdf(id); doc.save(doc.__reportFileName); showBanner('Report card downloaded.', 'success', 3000); }
  catch (err) { showBanner(`Could not make the report card: ${err?.message || err}`, 'warn'); }
  finally { if (label) label.textContent = old; if (btn) btn.disabled = false; }
}

// =======================================================================
// MONSOON CONDITIONS: waterlogging, slippery surfaces and hazards, asked when the road or
// junction was visited in the monsoon (1 Jun – 15 Oct). Kept OUT of the walkability score:
// it has its own monsoon score, so year-round scores stay comparable.
// =======================================================================
const MONSOON_RAIN = [
  { id: 'now', label: 'Raining while I walked' },
  { id: 'recent', label: 'Rained in the last 24 hours' },
  { id: 'dry', label: 'No rain for a day or more' },
  { id: 'unsure', label: 'Not sure' }
];
const MONSOON_WATER = [
  { id: 'none', label: 'No standing water', score: 100 },
  { id: 'puddles', label: 'Puddles you can step around', score: 70 },
  { id: 'ankle', label: 'Ankle-deep water', score: 30 },
  { id: 'knee', label: 'Knee-deep or impassable', score: 0 }
];
const MONSOON_LASTS = [
  { id: 'hour', label: 'Drains within an hour' },
  { id: 'hours', label: 'Stays a few hours' },
  { id: 'day', label: 'Stays a day or more' },
  { id: 'unsure', label: 'Not sure' }
];
const MONSOON_WHERE = [
  { id: 'footpath', label: 'On the footpath' },
  { id: 'shoulder', label: 'On the road shoulder' },
  { id: 'carriageway', label: 'On the carriageway' },
  { id: 'row', label: 'Whole road, edge to edge' }
];
// Older answers, mapped to the zones above
const MONSOON_WHERE_OLD = { road_edge: 'shoulder', entrances: 'footpath' };
// Somewhere to wait out a heavy shower: awnings, arcades, bus shelters, building overhangs
const MONSOON_SHELTER = [
  { id: 'most', label: 'Shelter along most of it', score: 100 },
  { id: 'some', label: 'Some shelter (a few awnings or bus stops)', score: 50 },
  { id: 'none', label: 'Little or no shelter', score: 0 }
];
const MONSOON_SLIPPERY = [
  { id: 'none', label: 'Not slippery', score: 100 },
  { id: 'some', label: 'Some moss or algae', score: 65 },
  { id: 'much', label: 'Slippery tiles or slabs along much of it', score: 30 },
  { id: 'dangerous', label: 'Dangerously slippery', score: 0 }
];
const MONSOON_HAZARDS = [
  { id: 'open_drain', label: 'Open drains or missing manhole covers' },
  { id: 'hidden_slabs', label: 'Broken slabs hidden under water' },
  { id: 'splash', label: 'Splashing from passing vehicles' },
  { id: 'blocked_drain', label: 'Blocked storm drains' }
];
const MONSOON_SHORT = {
  water: { puddles: 'Puddles', ankle: 'Waterlogs ankle-deep', knee: 'Waterlogs knee-deep' },
  slippery: { some: 'Some moss', much: 'Slippery', dangerous: 'Dangerously slippery' }
};

function normalizeMonsoon(raw) {
  const m = raw && typeof raw === 'object' ? raw : {};
  const pick = (list, v) => (list.some(o => o.id === v) ? v : null);
  const multi = (list, v) => (Array.isArray(v) ? v.filter(x => list.some(o => o.id === x)) : []);
  return {
    rain: pick(MONSOON_RAIN, m.rain),
    water: pick(MONSOON_WATER, m.water),
    lasts: pick(MONSOON_LASTS, m.lasts),
    where: multi(MONSOON_WHERE, Array.isArray(m.where) ? Array.from(new Set(m.where.map(x => MONSOON_WHERE_OLD[x] || x))) : []),
    shelter: pick(MONSOON_SHELTER, m.shelter),
    slippery: pick(MONSOON_SLIPPERY, m.slippery),
    hazards: multi(MONSOON_HAZARDS, m.hazards)
  };
}

function hasMonsoonAnswers(m) { return Boolean(m && (m.water || m.slippery || m.rain)); }

// Monsoon score: water 45%, slipperiness 30%, shelter from rain 10%, hazards 15%
// (each hazard ticked takes 25 off that part). Ratings saved before the shelter question
// are scored on the other three, re-weighted to 100%.
function computeMonsoonScore(m) {
  if (!m || !m.water || !m.slippery) return null;
  const w = (MONSOON_WATER.find(o => o.id === m.water) || {}).score;
  const s = (MONSOON_SLIPPERY.find(o => o.id === m.slippery) || {}).score;
  const h = Math.max(0, 100 - 25 * (m.hazards || []).length);
  const sh = m.shelter ? (MONSOON_SHELTER.find(o => o.id === m.shelter) || {}).score : null;
  if (sh === null || sh === undefined) return (0.45 * w + 0.30 * s + 0.15 * h) / 0.90;
  return 0.45 * w + 0.30 * s + 0.10 * sh + 0.15 * h;
}

function monsoonApplies(dateStr) { return seasonOf(dateStr) === 'monsoon'; }

const RAIN_ICON = '<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 17.7 7.5 4 4 0 0 1 17 15.5"/><path d="M8 18l-1 2.5M12 17.5l-1 3M16 18l-1 2.5"/></svg>';

function monsoonSessionFor(kind) { return kind === 'junction' ? junctionSession : currentSession; }

function setMonsoon(kind, field, value) {
  const s = monsoonSessionFor(kind);
  if (!s) return;
  s.monsoon = normalizeMonsoon(s.monsoon);
  if (field === 'where' || field === 'hazards') {
    const set = new Set(s.monsoon[field]);
    if (set.has(value)) set.delete(value); else set.add(value);
    s.monsoon[field] = Array.from(set);
  } else {
    s.monsoon[field] = s.monsoon[field] === value && field === 'lasts' ? null : value;
    if (field === 'water' && value === 'none') { s.monsoon.lasts = null; s.monsoon.where = []; }
  }
  if (kind === 'junction') { jnMarkDirty(); renderMonsoonCard('junction'); }
  else { markAuditFormDirty(); renderMonsoonCard('street'); renderWizardStepper(); }
}

function monsoonMissing(kind) {
  const s = monsoonSessionFor(kind);
  if (!s || !monsoonApplies(s.auditDate)) return [];
  const m = normalizeMonsoon(s.monsoon);
  const out = [];
  if (!m.rain) out.push('whether it had rained');
  if (!m.water) out.push('waterlogging');
  if (!m.slippery) out.push('slippery surfaces');
  if (!m.shelter) out.push('shelter from rain');
  return out;
}

function renderMonsoonCard(kind) {
  const box = byId(kind === 'junction' ? 'jn-monsoon-card' : 'monsoon-card');
  const s = monsoonSessionFor(kind);
  if (!box || !s) return;
  if (!monsoonApplies(s.auditDate)) { box.innerHTML = ''; box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const readOnly = kind === 'street' && isSessionReadOnly();
  const m = normalizeMonsoon(s.monsoon);
  const missing = monsoonMissing(kind);
  const chip = (field, o, on, multi) => `<button type="button" role="${multi ? 'checkbox' : 'radio'}" aria-checked="${on}" ${readOnly ? 'disabled' : ''}
      onclick="setMonsoon('${kind}', '${field}', '${o.id}')"
      class="monsoon-chip ${on ? 'is-on' : ''}">${multi ? `<span class="monsoon-tick" aria-hidden="true">${on ? '✓' : ''}</span>` : ''}${escapeHtml(o.label)}</button>`;
  const group = (title, field, list, required, multi = false, note = '') => `
    <div class="space-y-2">
      <div class="text-xs font-extrabold uppercase tracking-wider text-sky-950">${title}${required ? ' *' : ' <span class="normal-case font-semibold text-sky-800/80">(optional)</span>'}</div>
      ${note ? `<div class="text-[11px] text-sky-900/80 -mt-1">${note}</div>` : ''}
      <div role="${multi ? 'group' : 'radiogroup'}" aria-label="${escapeAttr(title)}" class="flex flex-wrap gap-2">${list.map(o => chip(field, o, multi ? m[field].includes(o.id) : m[field] === o.id, multi)).join('')}</div>
    </div>`;
  const sc = computeMonsoonScore(m);
  const what = kind === 'junction' ? 'junction' : 'road';
  box.innerHTML = `
    <section class="monsoon-card rounded-2xl p-4 sm:p-5 space-y-4" aria-labelledby="monsoon-title-${kind}">
      <div class="monsoon-rain" aria-hidden="true"></div>
      <div class="relative flex items-start gap-3">
        <span class="w-10 h-10 rounded-xl bg-sky-900 text-sky-100 flex items-center justify-center shrink-0">${RAIN_ICON}</span>
        <div class="flex-1 min-w-0">
          <h3 id="monsoon-title-${kind}" class="text-base font-extrabold text-sky-950">Monsoon conditions</h3>
          <p class="text-xs text-sky-900/85 mt-0.5">Since you visited on ${escapeHtml(formatReportDate(s.auditDate))}, in the monsoon, tell us how this ${what} copes with rain. This has its own monsoon score and doesn't change the walkability score.</p>
        </div>
        ${sc !== null ? `<div class="text-right shrink-0"><div class="text-[10px] font-extrabold uppercase tracking-wider text-sky-900">Monsoon</div><div class="text-2xl font-extrabold tabular-nums text-sky-950">${sc.toFixed(0)}</div></div>` : ''}
      </div>
      <div class="relative space-y-4">
        ${group('Did it rain?', 'rain', MONSOON_RAIN, true)}
        ${group('Waterlogging', 'water', MONSOON_WATER, true)}
        ${m.water && m.water !== 'none' ? group('How long does the water stay?', 'lasts', MONSOON_LASTS, false, false, 'Your best guess, or ask someone nearby.') : ''}
        ${m.water && m.water !== 'none' ? group('Where does it collect?', 'where', MONSOON_WHERE, false, true, 'Tick all that apply. See the key below.') + roadZonesKeyHtml() : ''}
        ${group('Slippery surfaces', 'slippery', MONSOON_SLIPPERY, true)}
        ${group('Shelter from rain', 'shelter', MONSOON_SHELTER, true, false, 'Awnings, arcades, bus shelters or overhangs where you could wait out a heavy shower.')}
        ${group('Hazards', 'hazards', MONSOON_HAZARDS, false, true, 'Tick all that apply.')}
      </div>
      ${missing.length && !readOnly ? `<p class="relative text-[11px] font-bold text-sky-950 bg-white/70 rounded-lg px-2.5 py-1.5 inline-block">Still to answer: ${escapeHtml(missing.join(', '))}</p>` : ''}
    </section>`;
}

// Key for "where does it collect": a road cut across, with each zone named
function roadZonesKeyHtml() {
  return `<div class="flex flex-col sm:flex-row sm:items-center gap-2 -mt-1">
      <svg viewBox="0 0 320 64" class="w-full max-w-sm rounded-lg bg-white/80 border border-sky-200" role="img" aria-label="Key: a road cut across. Footpath on each side, then the road shoulder beside the kerb, then the carriageway in the middle where vehicles drive. Whole road means all of it, edge to edge.">
        <rect x="6" y="18" width="44" height="14" fill="#CBD5E1"/><rect x="270" y="18" width="44" height="14" fill="#CBD5E1"/>
        <rect x="50" y="24" width="34" height="14" fill="#94A3B8"/><rect x="236" y="24" width="34" height="14" fill="#94A3B8"/>
        <rect x="84" y="24" width="152" height="14" fill="#4B5563"/>
        <line x1="160" y1="27" x2="160" y2="35" stroke="#FDE68A" stroke-width="1.5"/>
        <g font-size="9" font-weight="700" fill="#0C4A6E" text-anchor="middle">
          <text x="28" y="13">Footpath</text><text x="292" y="13">Footpath</text>
          <text x="67" y="52">Shoulder</text><text x="253" y="52">Shoulder</text>
          <text x="160" y="52">Carriageway</text>
        </g>
        <line x1="6" y1="60" x2="314" y2="60" stroke="#0C4A6E" stroke-width="1" stroke-dasharray="3 2"/>
      </svg>
      <p class="text-[11px] text-sky-900/85 leading-snug sm:max-w-[14rem]"><strong>Shoulder</strong>: the strip along the kerb, often where parked cars sit and people walk when the footpath is blocked. <strong>Whole road</strong>: footpath to footpath.</p>
    </div>`;
}

// Short summary for one or many ratings (review, popups, details, Seasons card)
function summarizeMonsoon(list) {
  const ms = (list || []).map(normalizeMonsoon).filter(m => m.water && m.slippery);
  if (!ms.length) return null;
  const scores = ms.map(computeMonsoonScore).filter(v => v !== null);
  const share = f => ms.filter(f).length / ms.length;
  const hazardCounts = {};
  ms.forEach(m => m.hazards.forEach(h => { hazardCounts[h] = (hazardCounts[h] || 0) + 1; }));
  const topHazards = Object.entries(hazardCounts).sort((a, b) => b[1] - a[1]).slice(0, 2)
    .map(([id]) => (MONSOON_HAZARDS.find(o => o.id === id) || {}).label).filter(Boolean);
  const order = ['none', 'puddles', 'ankle', 'knee'];
  const waters = ms.map(m => order.indexOf(m.water)).sort((a, b) => a - b);
  const typicalWater = order[waters[Math.floor(waters.length / 2)]];
  const sOrder = ['none', 'some', 'much', 'dangerous'];
  const slips = ms.map(m => sOrder.indexOf(m.slippery)).sort((a, b) => a - b);
  const typicalSlip = sOrder[slips[Math.floor(slips.length / 2)]];
  const sheltered = ms.filter(m => m.shelter);
  return {
    count: ms.length,
    rowFloodShare: share(m => (m.where || []).includes('row')),
    noShelterShare: sheltered.length ? sheltered.filter(m => m.shelter === 'none').length / sheltered.length : null,
    median: scores.length ? computeMedian(scores) : null,
    waterlogShare: share(m => m.water === 'ankle' || m.water === 'knee'),
    slipperyShare: share(m => m.slippery === 'much' || m.slippery === 'dangerous'),
    typicalWater, typicalSlip, topHazards
  };
}

function monsoonFlagsHtml(sum) {
  if (!sum) return '';
  const flags = [];
  if (MONSOON_SHORT.water[sum.typicalWater]) flags.push(MONSOON_SHORT.water[sum.typicalWater]);
  if (MONSOON_SHORT.slippery[sum.typicalSlip]) flags.push(MONSOON_SHORT.slippery[sum.typicalSlip]);
  if (sum.rowFloodShare >= 0.5) flags.push('Whole road floods');
  if (sum.noShelterShare !== null && sum.noShelterShare >= 0.5) flags.push('No shelter from rain');
  sum.topHazards.forEach(h => flags.push(h));
  if (!flags.length) flags.push('Copes well with rain');
  return flags.map(f => `<span class="inline-block px-2 py-0.5 rounded-full bg-sky-100 text-sky-950 border border-sky-300 text-[10px] font-bold">${escapeHtml(f)}</span>`).join(' ');
}

function monsoonStripHtml(sum, label = 'Monsoon') {
  if (!sum) return '';
  return `<div class="monsoon-strip rounded-lg px-2.5 py-1.5 space-y-1">
      <div class="flex items-center justify-between gap-2 text-[11px]">
        <span class="inline-flex items-center gap-1 font-extrabold text-sky-950">${RAIN_ICON.replace('w-5 h-5', 'w-4 h-4')}${escapeHtml(label)} · ${sum.count} rating${sum.count === 1 ? '' : 's'}</span>
        <span class="font-extrabold tabular-nums text-sky-950">${sum.median !== null ? sum.median.toFixed(0) + ' / 100' : '—'}</span>
      </div>
      <div class="flex flex-wrap gap-1">${monsoonFlagsHtml(sum)}</div>
    </div>`;
}

// Review step: what was answered about rain, with the monsoon score
function monsoonReviewHtml(sess, editJs) {
  if (!sess || !monsoonApplies(sess.auditDate)) return '';
  const m = normalizeMonsoon(sess.monsoon);
  if (!hasMonsoonAnswers(m)) return '';
  const sc = computeMonsoonScore(m);
  const lbl = (list, v) => (list.find(o => o.id === v) || {}).label || '—';
  const many = (list, vs) => vs.length ? vs.map(v => lbl(list, v)).join(', ') : 'None';
  const row = (a, b) => `<div class="flex items-baseline justify-between gap-3 py-1.5 border-b border-sky-200/70 last:border-b-0"><span class="text-xs text-sky-900/80">${a}</span><span class="text-sm font-semibold text-sky-950 text-right">${escapeHtml(b)}</span></div>`;
  return `<div class="monsoon-card rounded-2xl px-4 py-3">
      <div class="monsoon-rain" aria-hidden="true"></div>
      <div class="relative flex items-center justify-between gap-2">
        <span class="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-sky-950">${RAIN_ICON.replace('w-5 h-5', 'w-4 h-4')}Monsoon conditions</span>
        <span class="flex items-center gap-3">${sc !== null ? `<span class="text-lg font-extrabold tabular-nums text-sky-950">${sc.toFixed(0)}<span class="text-xs font-semibold"> / 100</span></span>` : ''}
          <button type="button" onclick="${editJs}" class="text-xs font-bold text-sky-950 underline">Edit</button></span>
      </div>
      <div class="relative mt-1">
        ${row('Rain', lbl(MONSOON_RAIN, m.rain))}${row('Waterlogging', lbl(MONSOON_WATER, m.water))}
        ${m.water && m.water !== 'none' ? row('Water stays', lbl(MONSOON_LASTS, m.lasts)) + row('Collects', many(MONSOON_WHERE, m.where)) : ''}
        ${row('Slippery', lbl(MONSOON_SLIPPERY, m.slippery))}${row('Shelter from rain', lbl(MONSOON_SHELTER, m.shelter))}${row('Hazards', many(MONSOON_HAZARDS, m.hazards))}
      </div>
      <p class="relative text-[11px] text-sky-900/80 mt-1">Kept separate: it doesn't change the walkability score.</p>
    </div>`;
}

function monsoonForSegment(seg) {
  const recs = (seg && Array.isArray(seg.submissions) ? seg.submissions : []).filter(r => isRatingCurrent(r) && r.monsoon);
  return summarizeMonsoon(recs.map(r => r.monsoon));
}

// =======================================================================
// MANAGE SUBMISSIONS (admins and moderators): one table of street and junction ratings with
// filters, sorting, problem finder, per-row actions and bulk actions. Moderators can do
// everything except delete.
// =======================================================================
let savedTab = 'list';          // list | manage
const MANAGE_PAGE_SIZE = 50;
const manageState = {
  q: '', kind: 'all', from: '', to: '', area: 'all', account: 'all', band: 'all', side: 'all',
  monsoon: 'all', problem: 'all', sort: 'date', dir: 'desc', page: 0
};
const manageSelected = new Set();
let manageRenameKey = null;
let manageFlagsKey = null;
let manageBusy = false;

function setSavedTab(tab) {
  savedTab = tab === 'manage' && canModerate() ? 'manage' : 'list';
  manageSelected.clear();
  if (savedTab === 'manage') {
    if (isAdminUser() && adminUsersState === 'idle') loadAdminUsers();
    if (isAdminUser() && nbSugState === 'idle') loadNbSuggestions();
    if (adminFlagsState === 'idle') loadAdminFlags();
  }
  renderSavedRoadsView();
}

function renderSavedTabs() {
  const bar = byId('saved-tabs');
  const view = byId('view-saved');
  if (!canModerate() && savedTab === 'manage') savedTab = 'list';
  if (view) view.classList.toggle('managing', savedTab === 'manage');
  if (!bar) return;
  bar.classList.toggle('hidden', !canModerate());
  bar.querySelectorAll('button[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === savedTab ? 'true' : 'false'));
}

// Account name for a user id: admins see usernames from the user list, others the public names
function manageAccountName(uid) {
  if (!uid) return '';
  const u = (adminUsersCache || []).find(x => String(x.id) === String(uid));
  if (u && u.username) return '@' + u.username;
  if (leaderboardNames && leaderboardNames.get && leaderboardNames.get(String(uid))) return '@' + leaderboardNames.get(String(uid));
  if (String(uid) === String(currentUserId())) return '@' + (currentUserProfile?.username || 'you');
  return 'Account';
}

// Every rating as one flat row
function manageRows() {
  const flagsBy = openFlagCountsByAudit();
  const flagList = id => (adminFlags || []).filter(f => String(f.audit_id) === String(id));
  const today = getTodayIsoDate();
  const streets = loadSavedSubmissions().map(i => i.submission).filter(Boolean).map(s => {
    const pts = normalizePathCoords(s.pathCoords, s.startCoord, s.stopCoord);
    const score = computeSubmissionWeightedScore(s);
    return {
      key: 'S:' + s.submissionId, kind: 'street', id: s.submissionId, groupId: String(s.roadId),
      name: String(s.roadName || '').trim(), area: String(s.locality || '').trim(),
      reviewer: getEffectiveReviewerName(s.reviewerName), userId: s.userId || null,
      date: s.auditDate || '', created: s.createdAt || '', slot: s.timingSlot || '',
      side: s.sideMode === 'one' && SIDE_CHIP[s.side] ? SIDE_CHIP[s.side] : 'Both sides', oneSide: s.sideMode === 'one',
      score: hasRecordedScore(score) ? Number(score) : null, length: computePathLengthMeters(pts) || 0,
      monsoon: Boolean(s.monsoon && s.monsoon.water), flags: flagsBy.get(String(s.submissionId)) || 0,
      flagList: flagList(s.submissionId), raw: s
    };
  });
  const junctions = (typeof junctionRatings !== 'undefined' ? junctionRatings : []).map(r => {
    const score = computeJunctionScore(r);
    return {
      key: 'J:' + r.submissionId, kind: 'junction', id: r.submissionId, groupId: 'J' + r.junctionId,
      name: String(r.junctionName || '').trim(), area: String(r.locality || '').trim(),
      reviewer: getEffectiveReviewerName(r.reviewerName), userId: r.userId || null,
      date: r.auditDate || '', created: r.createdAt || '', slot: r.timingSlot || '',
      side: '—', oneSide: false, score: hasRecordedScore(score) ? Number(score) : null, length: 0,
      monsoon: Boolean(r.monsoon), flags: 0, flagList: [], raw: r
    };
  });
  const rows = streets.concat(junctions);

  // ---- Problem finder ----
  const dupKey = r => [r.kind, r.groupId, r.date, r.userId || r.reviewer.toLowerCase(), r.side].join('|');
  const dupCount = new Map();
  rows.forEach(r => dupCount.set(dupKey(r), (dupCount.get(dupKey(r)) || 0) + 1));
  const byGroup = new Map();
  rows.forEach(r => { if (r.score !== null) { if (!byGroup.has(r.groupId)) byGroup.set(r.groupId, []); byGroup.get(r.groupId).push(r); } });
  rows.forEach(r => {
    const p = [];
    if (dupCount.get(dupKey(r)) > 1) p.push({ id: 'duplicate', label: 'Possible duplicate' });
    if (r.kind === 'street' && r.length > 0 && r.length < 25) p.push({ id: 'route', label: 'Very short route' });
    if (r.kind === 'street' && r.length > 4000) p.push({ id: 'route', label: 'Very long route' });
    if (r.kind === 'street' && r.length === 0) p.push({ id: 'route', label: 'No route' });
    const peers = (byGroup.get(r.groupId) || []).filter(x => x.key !== r.key);
    if (r.score !== null && peers.length >= 2) {
      const med = computeMedian(peers.map(x => x.score));
      if (Math.abs(r.score - med) >= 30) p.push({ id: 'outlier', label: `Far from other ratings (${med.toFixed(0)})` });
    }
    if (r.date && r.date > today) p.push({ id: 'date', label: 'Date in the future' });
    if (r.date && r.date < '2020-01-01') p.push({ id: 'date', label: 'Very old date' });
    if (!r.date) p.push({ id: 'date', label: 'No date' });
    if (!r.name || /^unnamed/i.test(r.name)) p.push({ id: 'name', label: 'No place name' });
    if (r.area && !isListedNeighbourhood(r.area)) p.push({ id: 'area', label: 'Neighbourhood not on the list' });
    if (r.score === null) p.push({ id: 'score', label: 'No score' });
    r.problems = p;
  });
  return rows;
}

const MANAGE_PROBLEM_TYPES = [
  { id: 'flagged', label: 'Flagged' },
  { id: 'duplicate', label: 'Possible duplicates' },
  { id: 'outlier', label: 'Far from other ratings' },
  { id: 'route', label: 'Odd routes' },
  { id: 'date', label: 'Odd dates' },
  { id: 'name', label: 'No place name' },
  { id: 'area', label: 'Neighbourhood not on the list' },
  { id: 'score', label: 'No score' }
];

function manageFilterRows(rows) {
  const s = manageState;
  const q = s.q.trim().toLowerCase();
  const band = sc => sc === null ? 'none' : sc >= 70 ? 'good' : sc >= 40 ? 'moderate' : 'poor';
  return rows.filter(r => {
    if (s.kind !== 'all' && r.kind !== s.kind) return false;
    if (q && ![r.name, r.area, r.reviewer, r.id, manageAccountName(r.userId)].join(' ').toLowerCase().includes(q)) return false;
    if (s.from && (!r.date || r.date < s.from)) return false;
    if (s.to && (!r.date || r.date > s.to)) return false;
    if (s.area !== 'all' && r.area !== s.area) return false;
    if (s.account === 'account' && !r.userId) return false;
    if (s.account === 'anonymous' && r.userId) return false;
    if (s.band !== 'all' && band(r.score) !== s.band) return false;
    if (s.side === 'one' && !r.oneSide) return false;
    if (s.side === 'both' && (r.oneSide || r.kind !== 'street')) return false;
    if (s.monsoon === 'yes' && !r.monsoon) return false;
    if (s.monsoon === 'no' && r.monsoon) return false;
    if (s.problem === 'any' && !r.problems.length && !r.flags) return false;
    if (s.problem === 'flagged' && !r.flags) return false;
    if (!['all', 'any', 'flagged'].includes(s.problem) && !r.problems.some(p => p.id === s.problem)) return false;
    return true;
  });
}

function manageSortRows(rows) {
  const { sort, dir } = manageState;
  const val = r => sort === 'name' ? r.name.toLowerCase() : sort === 'area' ? r.area.toLowerCase() : sort === 'reviewer' ? r.reviewer.toLowerCase()
    : sort === 'score' ? (r.score ?? -1) : sort === 'length' ? r.length : sort === 'problems' ? (r.problems.length + r.flags * 2) : (r.date + '|' + r.created);
  const m = dir === 'asc' ? 1 : -1;
  return rows.slice().sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * m || String(a.id).localeCompare(String(b.id)); });
}

function setManageFilter(field, value) {
  manageState[field] = value;
  manageState.page = 0;
  renderManagePanel();
}

let manageSearchTimer = null;
function onManageSearch(v) {
  clearTimeout(manageSearchTimer);
  manageSearchTimer = setTimeout(() => { manageState.q = v; manageState.page = 0; renderManagePanel(true); }, 250);
}

function setManageSort(col) {
  if (manageState.sort === col) manageState.dir = manageState.dir === 'asc' ? 'desc' : 'asc';
  else { manageState.sort = col; manageState.dir = ['name', 'area', 'reviewer'].includes(col) ? 'asc' : 'desc'; }
  renderManagePanel();
}

function clearManageFilters() {
  Object.assign(manageState, { q: '', kind: 'all', from: '', to: '', area: 'all', account: 'all', band: 'all', side: 'all', monsoon: 'all', problem: 'all', page: 0 });
  renderManagePanel();
}

function toggleManageRow(key) {
  if (manageSelected.has(key)) manageSelected.delete(key); else manageSelected.add(key);
  renderManagePanel();
}

function toggleManageAll(keysCsv) {
  const keys = String(keysCsv || '').split(',').filter(Boolean);
  const allOn = keys.length && keys.every(k => manageSelected.has(k));
  keys.forEach(k => allOn ? manageSelected.delete(k) : manageSelected.add(k));
  renderManagePanel();
}

function renderManagePanel(keepFocus) {
  const box = byId('manage-panel');
  if (!box) return;
  if (!canModerate()) { box.innerHTML = ''; return; }
  const focusedSearch = keepFocus && document.activeElement && document.activeElement.id === 'manage-search';
  const caret = focusedSearch ? document.activeElement.selectionStart : null;
  const all = manageRows();
  const filtered = manageSortRows(manageFilterRows(all));
  const pages = Math.max(1, Math.ceil(filtered.length / MANAGE_PAGE_SIZE));
  manageState.page = Math.min(manageState.page, pages - 1);
  const pageRows = filtered.slice(manageState.page * MANAGE_PAGE_SIZE, (manageState.page + 1) * MANAGE_PAGE_SIZE);
  // drop selections that no longer exist
  const allKeys = new Set(all.map(r => r.key));
  Array.from(manageSelected).forEach(k => { if (!allKeys.has(k)) manageSelected.delete(k); });
  const filteredKeys = filtered.map(r => r.key);
  const allFilteredOn = filteredKeys.length > 0 && filteredKeys.every(k => manageSelected.has(k));
  const areas = Array.from(new Set(all.map(r => r.area).filter(Boolean))).sort();
  const s = manageState;
  const sel = (field, opts) => `<select onchange="setManageFilter('${field}', this.value)" class="manage-select">${opts.map(([v, l]) => `<option value="${escapeAttr(v)}" ${s[field] === v ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('')}</select>`;
  const activeFilters = ['kind', 'area', 'account', 'band', 'side', 'monsoon', 'problem'].filter(k => s[k] !== 'all').length + (s.q ? 1 : 0) + (s.from ? 1 : 0) + (s.to ? 1 : 0);

  // problem summary
  const counts = {};
  all.forEach(r => { if (r.flags) counts.flagged = (counts.flagged || 0) + 1; r.problems.forEach(p => { counts[p.id] = (counts[p.id] || 0) + 1; }); });
  const summary = MANAGE_PROBLEM_TYPES.filter(t => counts[t.id]).map(t =>
    `<button type="button" onclick="setManageFilter('problem', '${s.problem === t.id ? 'all' : t.id}')" class="manage-chip ${s.problem === t.id ? 'is-on' : ''} ${t.id === 'flagged' ? 'is-flag' : ''}">${escapeHtml(t.label)} <span class="tabular-nums">${counts[t.id]}</span></button>`).join('');

  const th = (col, label, cls = '') => `<button type="button" onclick="setManageSort('${col}')" class="manage-th ${cls}" aria-sort="${s.sort === col ? (s.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">${label}${s.sort === col ? `<span aria-hidden="true">${s.dir === 'asc' ? '▲' : '▼'}</span>` : ''}</button>`;
  const admin = isAdminUser();
  const nSel = manageSelected.size;

  box.innerHTML = `
    <div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 space-y-3">
      <div class="flex flex-col sm:flex-row gap-2 sm:items-center">
        <input id="manage-search" type="search" value="${escapeAttr(s.q)}" oninput="onManageSearch(this.value)" placeholder="Search place, area, reviewer, account or ID"
          class="flex-1 rounded-xl border border-gray-300 bg-white px-3.5 py-2 text-sm text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent">
        <div class="flex items-center gap-2 text-xs text-audit-slate">
          <label class="flex items-center gap-1">From <input type="date" value="${escapeAttr(s.from)}" onchange="setManageFilter('from', this.value)" class="manage-select"></label>
          <label class="flex items-center gap-1">to <input type="date" value="${escapeAttr(s.to)}" onchange="setManageFilter('to', this.value)" class="manage-select"></label>
        </div>
      </div>
      <div class="flex flex-wrap gap-2">
        ${sel('kind', [['all', 'Streets and junctions'], ['street', 'Streets'], ['junction', 'Junctions']])}
        ${sel('area', [['all', 'All areas'], ...areas.map(a => [a, a])])}
        ${sel('account', [['all', 'Everyone'], ['account', 'With an account'], ['anonymous', 'Anonymous']])}
        ${sel('band', [['all', 'Any score'], ['good', 'Good (70+)'], ['moderate', 'Moderate (40–69)'], ['poor', 'Poor (under 40)'], ['none', 'No score']])}
        ${sel('side', [['all', 'Any side'], ['one', 'One side'], ['both', 'Both sides']])}
        ${sel('monsoon', [['all', 'Monsoon or not'], ['yes', 'With monsoon answers'], ['no', 'No monsoon answers']])}
        ${sel('problem', [['all', 'With or without problems'], ['any', 'Any problem or flag'], ...MANAGE_PROBLEM_TYPES.map(t => [t.id, t.label])])}
        ${activeFilters ? `<button type="button" onclick="clearManageFilters()" class="text-xs font-bold text-audit-slate underline px-1">Clear ${activeFilters} filter${activeFilters === 1 ? '' : 's'}</button>` : ''}
      </div>
      ${summary ? `<div class="flex flex-wrap items-center gap-1.5 pt-1 border-t border-gray-100"><span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted mr-1">Problems found</span>${summary}</div>` : ''}
    </div>

    <div class="manage-bulk ${nSel ? '' : 'hidden'} sticky top-16 z-20 bg-audit-ink text-white rounded-2xl px-4 py-2.5 flex flex-wrap items-center gap-2 shadow-lg">
      <span class="text-sm font-extrabold tabular-nums mr-1">${nSel} selected</span>
      <button type="button" onclick="manageBulkExport()" class="manage-bulk-btn">Export CSV</button>
      <button type="button" onclick="manageBulkPdfs()" class="manage-bulk-btn">Download PDFs</button>
      ${admin ? `<button type="button" onclick="manageBulkDelete()" class="manage-bulk-btn is-danger">Delete</button>` : ''}
      <button type="button" onclick="manageSelected.clear(); renderManagePanel()" class="ml-auto text-xs font-bold underline text-white/80">Clear selection</button>
    </div>

    <div class="bg-white rounded-2xl border border-audit-line shadow-xs overflow-hidden">
      <div class="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-gray-100 text-xs text-audit-slate">
        <span><strong class="text-audit-ink tabular-nums">${filtered.length}</strong> of ${all.length} ratings</span>
        <label class="flex items-center gap-2 font-bold text-audit-ink cursor-pointer">
          <input type="checkbox" ${allFilteredOn ? 'checked' : ''} onchange="toggleManageAll('${escapeAttr(filteredKeys.join(','))}')" class="manage-check"> Select all ${filtered.length}
        </label>
      </div>
      <div class="manage-head hidden lg:grid">
        <span></span>${th('name', 'Place')}${th('reviewer', 'Reviewer')}${th('date', 'Walked')}${th('score', 'Score', 'justify-end')}${th('problems', 'Problems')}<span class="manage-th">Actions</span>
      </div>
      <div class="divide-y divide-gray-100">
        ${pageRows.length ? pageRows.map(r => manageRowHtml(r, admin)).join('') : `<div class="px-4 py-10 text-center text-sm text-audit-muted">No ratings match these filters.</div>`}
      </div>
      ${pages > 1 ? `<div class="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-gray-100 text-xs">
        <button type="button" ${s.page === 0 ? 'disabled' : ''} onclick="manageState.page--; renderManagePanel(); byId('manage-panel').scrollIntoView({block:'start'})" class="manage-page-btn">← Previous</button>
        <span class="text-audit-slate tabular-nums">Page ${s.page + 1} of ${pages}</span>
        <button type="button" ${s.page >= pages - 1 ? 'disabled' : ''} onclick="manageState.page++; renderManagePanel(); byId('manage-panel').scrollIntoView({block:'start'})" class="manage-page-btn">Next →</button>
      </div>` : ''}
    </div>`;
  if (focusedSearch) {
    const el = byId('manage-search');
    if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch (_) {} }
  }
}

function manageRowHtml(r, admin) {
  const key = escapeAttr(r.key);
  const on = manageSelected.has(r.key);
  const acct = r.userId ? manageAccountName(r.userId) : '';
  const slot = (TIMING_SLOTS.find(t => t.id === r.slot) || {}).label || '';
  const typeIcon = r.kind === 'junction'
    ? junctionIconHtml(scoreToColorHex(r.score), false).replace('jn-icon', 'jn-icon jn-legend')
    : `<span class="inline-block w-3.5 h-1.5 rounded-full" style="background:${scoreToColorHex(r.score)}"></span>`;
  const chips = [
    r.flags ? `<button type="button" onclick="toggleManageFlags('${key}')" class="manage-flag-chip">⚑ ${r.flags} flag${r.flags === 1 ? '' : 's'}</button>` : '',
    ...r.problems.map(p => `<span class="manage-problem-chip">${escapeHtml(p.label)}</span>`)
  ].join('');
  const renaming = manageRenameKey === r.key;
  const reviewerCell = renaming
    ? `<form onsubmit="event.preventDefault(); saveManageRename('${key}', this.elements.n.value)" class="flex items-center gap-1">
        <input name="n" value="${escapeAttr(r.reviewer === 'Anonymous' ? '' : r.reviewer)}" maxlength="60" class="manage-select w-36" aria-label="Reviewer name" autofocus>
        <button type="submit" class="manage-act is-primary">Save</button><button type="button" onclick="manageRenameKey=null; renderManagePanel()" class="manage-act">Cancel</button></form>`
    : `<span class="block truncate text-xs font-semibold text-audit-ink">${escapeHtml(r.reviewer)}</span>${acct ? `<span class="block truncate text-[10px] font-bold text-audit-slate">${escapeHtml(acct)}</span>` : '<span class="block text-[10px] text-audit-muted">No account</span>'}`;
  const flagsOpen = manageFlagsKey === r.key && r.flagList.length;
  return `
    <div class="manage-row ${on ? 'is-selected' : ''}">
      <label class="manage-cell-check"><input type="checkbox" ${on ? 'checked' : ''} onchange="toggleManageRow('${key}')" class="manage-check" aria-label="Select ${escapeAttr(r.name || r.id)}"></label>
      <div class="min-w-0">
        <div class="flex items-center gap-1.5 min-w-0">${typeIcon}<span class="text-sm font-bold text-audit-ink truncate">${escapeHtml(r.name || 'Unnamed')}</span></div>
        <div class="text-[10px] text-audit-muted truncate">${escapeHtml([r.kind === 'junction' ? 'Junction' : r.area, r.kind === 'street' ? r.side : '', r.kind === 'street' && r.length ? formatKm(r.length) : '', r.id].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="min-w-0">${reviewerCell}</div>
      <div class="text-xs text-audit-ink tabular-nums">${r.date ? escapeHtml(formatReportDate(r.date)) : '—'}${slot ? `<span class="block text-[10px] text-audit-muted">${escapeHtml(slot)}</span>` : ''}${r.monsoon ? '<span class="block text-[10px] font-bold text-sky-800">Monsoon</span>' : ''}</div>
      <div class="lg:text-right">${scorePillHtml(r.score, 'sm')}</div>
      <div class="${chips ? 'flex' : 'hidden lg:flex'} flex-wrap gap-1 min-w-0">${chips || '<span class="text-[10px] text-audit-muted">—</span>'}</div>
      <div class="flex flex-wrap gap-1 lg:justify-end">
        <button type="button" onclick="manageEdit('${key}')" class="manage-act is-primary">Edit</button>
        <button type="button" onclick="manageShowOnMap('${key}')" class="manage-act">Map</button>
        <button type="button" onclick="manageRowPdf(this, '${key}')" class="manage-act">PDF</button>
        <button type="button" onclick="manageRenameKey='${key}'; renderManagePanel()" class="manage-act" title="Change the reviewer name shown on this rating">Rename</button>
        ${admin ? `<button type="button" onclick="manageDeleteOne('${key}')" class="manage-act is-danger">Delete</button>` : ''}
      </div>
      ${flagsOpen ? `<div class="manage-flags">
        <ul class="space-y-1">${r.flagList.map(f => `<li class="text-xs"><strong>${escapeHtml((FLAG_REASONS.find(x => x.id === f.reason) || { label: f.reason }).label)}</strong>${f.reporter_role === 'moderator' || f.reporter_role === 'admin' ? ` <span class="text-violet-800 font-bold">(${roleLabel(f.reporter_role)})</span>` : ''}${f.note ? ` — “${escapeHtml(f.note)}”` : ''} <span class="text-audit-muted">${escapeHtml(formatReportDate(String(f.created_at || '').slice(0, 10)))}</span></li>`).join('')}</ul>
        <div class="flex gap-2 mt-2">
          <button type="button" onclick="closeAuditFlags('${escapeAttr(r.id)}', 'resolved')" class="manage-act is-primary">Mark fixed</button>
          <button type="button" onclick="closeAuditFlags('${escapeAttr(r.id)}', 'dismissed')" class="manage-act">Dismiss</button>
        </div>
      </div>` : ''}
    </div>`;
}

function manageFind(key) { return manageRows().find(r => r.key === key); }

function toggleManageFlags(key) {
  manageFlagsKey = manageFlagsKey === key ? null : key;
  renderManagePanel();
}

function manageEdit(key) {
  const r = manageFind(key);
  if (!r) return;
  if (r.kind === 'junction') editJunctionRating(r.id);
  else loadSavedRoadForEditing(r.id);
}

function manageShowOnMap(key) {
  const r = manageFind(key);
  if (!r) return;
  if (r.kind === 'junction') focusJunctionOnMap(Number(r.raw.junctionId));
  else showContributorRoad(Number(r.raw.roadId));
}

async function manageRowPdf(btn, key) {
  const r = manageFind(key);
  if (!r) return;
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    if (r.kind === 'junction') await downloadJunctionReport(null, r.id);
    else await downloadReportCard(r.id);
  } finally { if (btn) { btn.disabled = false; btn.textContent = 'PDF'; } }
}

// Change the reviewer name shown on one rating (the rating keeps its account link)
async function saveManageRename(key, newName) {
  const r = manageFind(key);
  if (!r || manageBusy) return;
  if (!(await verifyEditorSession('rename reviewers'))) return;
  const name = String(newName || '').trim().slice(0, 60);
  if (findProfanity(name)) { showBanner('Please choose a reviewer name without offensive words.', 'warn', 5000); return; }
  manageBusy = true;
  try {
    if (r.kind === 'junction') {
      const rec = junctionRatings.find(x => x.submissionId === r.id);
      if (!rec) return;
      const next = { ...rec, reviewerName: name };
      if (isSupabaseReady()) {
        const { error } = await supabaseClient.from('junction_audits').update({ audit_json: next, updated_at: new Date().toISOString() }).eq('id', r.id);
        if (error) throw error;
      }
      Object.assign(rec, next); writeJunctionCache(); rebuildJunctions(); renderJunctionLayer();
    } else {
      const items = loadSavedSubmissions();
      const item = items.find(i => i.submission?.submissionId === r.id);
      if (!item) return;
      const sub = { ...item.submission, reviewerName: name };
      if (isSupabaseReady()) {
        const { error } = await supabaseClient.from('road_audits').update({ audit_json: { ...sub, subScores: subScoresOf(sub) }, updated_at: new Date().toISOString() }).eq('id', r.id);
        if (error) throw error;
      }
      item.submission = sub;
      writeSavedSubmissions(items);
      allSegments = rebuildSegmentsFromSubmissions(items); persistSegmentsToStorage(allSegments); applyFiltersAndRender();
    }
    manageRenameKey = null;
    showBanner(name ? `Reviewer name changed to “${name}”.` : 'Reviewer name cleared.', 'success', 3500);
  } catch (err) {
    showBanner(`Could not change the name: ${err?.message || err}`, 'warn', 6000);
  } finally {
    manageBusy = false;
    renderManagePanel();
  }
}

function manageSelectedRows() {
  const rows = manageRows();
  return rows.filter(r => manageSelected.has(r.key));
}

function manageBulkExport() {
  const rows = manageSortRows(manageSelectedRows());
  if (!rows.length) return;
  const headers = ['id', 'type', 'place', 'area', 'reviewer', 'account', 'audit_date', 'time_of_day', 'side', 'score', 'route_length_m', 'monsoon', 'open_flags', 'problems'];
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = rows.map(r => [
    r.id, r.kind, r.name, r.area, r.reviewer, r.userId ? manageAccountName(r.userId) : '', r.date,
    (TIMING_SLOTS.find(t => t.id === r.slot) || {}).label || r.slot, r.kind === 'street' ? r.side : '',
    r.score !== null ? r.score.toFixed(1) : '', r.kind === 'street' ? Math.round(r.length) : '', r.monsoon ? 'yes' : '',
    r.flags || '', r.problems.map(p => p.label).join('; ')
  ].map(esc).join(','));
  const blob = new Blob([[headers.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `walking-ratings-selected-${getTodayIsoDate()}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showBanner(`Exported ${rows.length} rating${rows.length === 1 ? '' : 's'}.`, 'success', 3000);
}

async function manageBulkPdfs() {
  const rows = manageSelectedRows();
  if (!rows.length || manageBusy) return;
  const MAX = 25;
  const list = rows.slice(0, MAX);
  if (rows.length > MAX) showBanner(`Downloading the first ${MAX} of ${rows.length} PDFs. Select fewer to get the rest.`, 'info', 5000);
  manageBusy = true;
  try {
    for (let i = 0; i < list.length; i++) {
      showBanner(`Preparing PDF ${i + 1} of ${list.length}…`, 'info', 2500);
      try {
        if (list[i].kind === 'junction') await downloadJunctionReport(null, list[i].id);
        else await downloadReportCard(list[i].id);
      } catch (_) {}
      await new Promise(res => setTimeout(res, 400));
    }
    showBanner(`Downloaded ${list.length} PDF${list.length === 1 ? '' : 's'}. Your browser may ask to allow several downloads.`, 'success', 5000);
  } finally { manageBusy = false; }
}

async function manageDeleteOne(key) {
  const r = manageFind(key);
  if (!r) return;
  if (r.kind === 'junction') await deleteJunctionRating(r.id);
  else await deleteSavedRoad(r.id);
  manageSelected.delete(key);
  renderManagePanel();
}

// Delete many at once: one confirmation, then two database calls
async function manageBulkDelete() {
  const rows = manageSelectedRows();
  if (!rows.length || manageBusy) return;
  if (!(await verifyAdminSession('delete ratings'))) return;
  const ok = await requestUserConfirmation(
    `Delete ${rows.length} rating${rows.length === 1 ? '' : 's'}?`,
    `They are removed from the map and the database. This cannot be undone. Consider exporting them to CSV first.`,
    { confirmLabel: `Delete ${rows.length}`, cancelLabel: 'Cancel' });
  if (!ok) return;
  manageBusy = true;
  const streetIds = rows.filter(r => r.kind === 'street').map(r => r.id);
  const jnIds = rows.filter(r => r.kind === 'junction').map(r => r.id);
  try {
    if (isSupabaseReady()) {
      for (let i = 0; i < streetIds.length; i += 100) {
        const { error } = await supabaseClient.from('road_audits').delete().in('id', streetIds.slice(i, i + 100));
        if (error) throw error;
      }
      for (let i = 0; i < jnIds.length; i += 100) {
        const { error } = await supabaseClient.from('junction_audits').delete().in('id', jnIds.slice(i, i + 100));
        if (error) throw error;
      }
    }
    if (streetIds.length) {
      const gone = new Set(streetIds.map(String));
      const next = loadSavedSubmissions().filter(item => !gone.has(String(item.submission?.submissionId)));
      writeSavedSubmissions(next);
      allSegments = rebuildSegmentsFromSubmissions(next); persistSegmentsToStorage(allSegments); applyFiltersAndRender();
    }
    if (jnIds.length) {
      const gone = new Set(jnIds.map(String));
      junctionRatings = junctionRatings.filter(r => !gone.has(String(r.submissionId)));
      writeJunctionCache(); rebuildJunctions(); renderJunctionLayer();
    }
    manageSelected.clear();
    showBanner(`Deleted ${rows.length} rating${rows.length === 1 ? '' : 's'}.`, 'success', 4000);
  } catch (err) {
    showBanner(`Could not delete: ${err?.message || err}. Nothing was removed from this page; refresh to check.`, 'warn', 7000);
  } finally {
    manageBusy = false;
    renderManagePanel();
  }
}

// ---- Password helpers: show/hide, and a strong random password on sign-up ----
function passwordToolsHtml(inputId, withSuggest) {
  const id = escapeAttr(inputId);
  return `<div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
      <button type="button" id="${id}-show" onclick="togglePasswordVisible('${id}')" class="text-[11px] font-bold text-audit-slate underline">Show password</button>
      ${withSuggest ? `<button type="button" onclick="suggestPassword('${id}')" class="inline-flex items-center gap-1 text-[11px] font-bold text-audit-ink bg-audit-accentSoft border border-audit-accent/60 rounded-full px-2.5 py-1 hover:bg-audit-accent transition">
          <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>
          Suggest a strong password</button>` : ''}
      <button type="button" id="${id}-copy" onclick="copyPassword('${id}')" class="hidden text-[11px] font-bold text-audit-slate underline">Copy</button>
    </div>
    ${withSuggest ? `<p id="${id}-tip" class="hidden mt-1 text-[11px] text-audit-muted">Save this password in your phone or browser's password manager.</p>` : ''}`;
}

function togglePasswordVisible(inputId, forceShow) {
  const input = byId(inputId);
  const btn = byId(`${inputId}-show`);
  if (!input) return;
  const show = forceShow ?? input.type === 'password';
  input.type = show ? 'text' : 'password';
  if (btn) btn.textContent = show ? 'Hide password' : 'Show password';
}

// 16 random characters from an alphabet without look-alikes (no 0/O, 1/l/I), in groups of 4
function generateStrongPassword() {
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789'];
  const all = sets.join('');
  const rand = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
  let chars;
  do {
    chars = Array.from({ length: 16 }, () => all[rand(all.length)]);
  } while (!sets.every(set => chars.some(c => set.includes(c))));
  return chars.join('').replace(/(.{4})(?!$)/g, '$1-');
}

function suggestPassword(inputId) {
  const input = byId(inputId);
  if (!input) return;
  input.value = generateStrongPassword();
  input.dispatchEvent(new Event('input', { bubbles: true }));
  togglePasswordVisible(inputId, true);
  byId(`${inputId}-copy`)?.classList.remove('hidden');
  byId(`${inputId}-tip`)?.classList.remove('hidden');
  input.focus();
  input.select?.();
}

async function copyPassword(inputId) {
  const input = byId(inputId);
  const btn = byId(`${inputId}-copy`);
  if (!input || !input.value) return;
  try { await navigator.clipboard.writeText(input.value); }
  catch (_) { input.select?.(); try { document.execCommand('copy'); } catch (__) {} }
  if (btn) { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy'; }, 1800); }
}

// ---- Header menu (leaderboard, about, language) ----
function closeHeaderMenu() { closeAccountDrawer(); }

// ---- Account drawer: slides in from the account button (account, admin tools, about, language) ----
function renderAccountDrawer() {
  const who = byId('account-drawer-who'), links = byId('account-drawer-links'), foot = byId('account-drawer-foot');
  if (!who) return;
  const item = (icon, label, onclick, extra = '') => `<button type="button" class="hm-item${extra}" onclick="closeAccountDrawer(); ${onclick}">${icon}<span>${label}</span></button>`;
  const ic = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const go = v => `guardLeaveAuditForm(() => switchView('${v}'), Boolean(currentSession?.isEditingSavedEntry))`;
  if (isSignedIn()) {
    const name = currentUserDisplayName();
    const role = isAdminUser() ? 'Admin' : isModeratorUser() ? 'Moderator' : 'Contributor';
    who.innerHTML = `<div class="flex items-center gap-3 rounded-2xl bg-audit-ink text-white px-3.5 py-3">
        <span class="w-11 h-11 rounded-full bg-audit-accent text-audit-ink flex items-center justify-center text-lg font-extrabold shrink-0" aria-hidden="true">${escapeHtml((name.trim()[0] || 'U').toUpperCase())}</span>
        <span class="min-w-0"><span class="block text-sm font-extrabold truncate" data-no-i18n>${escapeHtml(name)}</span><span class="block text-[11px] text-audit-accent font-bold">${role}</span></span>
      </div>`;
    const waiting = staffPendingCount();
    const flags = waiting ? `<span class="ml-auto px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] tabular-nums" title="Waiting for the team">${waiting}</span>` : '';
    links.innerHTML = item(ic('<path d="M12 20V10M18 20V4M6 20v-4"></path>'), 'My contributions', go('account'), currentView === 'account' && appMode !== 'dashboard' ? ' is-active' : '')
      + (canModerate() ? `<button type="button" class="hm-item${currentView === 'admin' && appMode !== 'dashboard' ? ' is-active' : ''}" onclick="closeAccountDrawer(); openAdminTab()">${ic('<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"></path><path d="M9 12l2 2 4-4"></path>')}<span>${isAdminUser() ? 'Admin tools' : 'Moderator tools'}</span>${flags}</button>` : '');
    foot.innerHTML = `<button type="button" onclick="closeAccountDrawer(); signOutCurrentUser()" class="w-full px-4 py-2.5 rounded-xl border border-audit-line text-sm font-extrabold text-audit-ink hover:bg-gray-50">Sign out</button>`;
  } else {
    who.innerHTML = `<div class="rounded-2xl bg-audit-ink text-white px-4 py-4">
        <div class="text-sm font-extrabold">Sign in to track what you contribute</div>
        <p class="text-[11px] text-white/70 mt-1">Count your roads and kilometres, earn milestones and appear on the leaderboard.</p>
        <div class="grid grid-cols-2 gap-2 mt-3">
          <button type="button" onclick="closeAccountDrawer(); accountAuthTab = 'signin'; ${go('account')}" class="px-3 py-2 rounded-xl bg-audit-accent text-audit-ink text-xs font-extrabold">Sign in</button>
          <button type="button" onclick="closeAccountDrawer(); accountAuthTab = 'signup'; ${go('account')}" class="px-3 py-2 rounded-xl bg-white/10 border border-white/25 text-white text-xs font-extrabold">Create account</button>
        </div>
      </div>`;
    links.innerHTML = '';
    foot.innerHTML = '';
  }
  const about = byId('header-info-btn');
  if (about) about.classList.toggle('is-active', appMode !== 'dashboard' && ['about', 'privacy', 'terms'].includes(currentView));
  refreshInstallButton();
}
function openAccountDrawer() {
  const w = byId('account-drawer-wrap'); if (!w) return;
  renderAccountDrawer();
  w.classList.remove('hidden'); w.setAttribute('aria-hidden', 'false');
  byId('header-account-btn')?.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => { w.classList.add('is-open'); setTimeout(() => w.querySelector('#account-drawer button')?.focus(), 60); });
}
function closeAccountDrawer() {
  const w = byId('account-drawer-wrap'); if (!w || w.classList.contains('hidden')) return;
  w.classList.remove('is-open'); w.setAttribute('aria-hidden', 'true');
  byId('header-account-btn')?.setAttribute('aria-expanded', 'false');
  setTimeout(() => w.classList.add('hidden'), 220);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !byId('lang-prompt')?.classList.contains('hidden')) { chooseAccountLang(window.sowI18n?.lang || 'en'); return; } if (e.key === 'Escape' && !byId('account-drawer-wrap')?.classList.contains('hidden')) { closeAccountDrawer(); byId('header-account-btn')?.focus(); } });
window.addEventListener('sow:lang', () => { if (!byId('account-drawer-wrap')?.classList.contains('hidden')) renderAccountDrawer(); });

// ---- Admin tools page (admins and moderators) ----
const ADMIN_TABS = [{ id: 'overview', label: 'Overview' }, { id: 'manage', label: 'Manage ratings', count: 'manage' }, { id: 'flags', label: 'Flags', count: 'flags' }, { id: 'overlaps', label: 'Overlapping roads', count: 'overlaps' }, { id: 'nb', label: 'Neighbourhood names', count: 'nb' }, { id: 'feed', label: 'Feed', count: 'feed' }, { id: 'sponsors', label: 'Sponsors' }, { id: 'people', label: 'People & roles' }];
const MOD_TABS = [{ id: 'overview', label: 'Overview' }, { id: 'manage', label: 'Manage ratings', count: 'manage' }, { id: 'flags', label: 'Flags', count: 'flags' }, { id: 'feed', label: 'Feed', count: 'feed' }];
let adminTab = 'overview';
function adminTabsHtml(tabs, active, counts) {
  return `<div class="flex items-center justify-between gap-3 flex-wrap">
      <h2 class="text-lg sm:text-xl font-extrabold text-audit-ink">${isAdminUser() ? 'Admin tools' : 'Moderator tools'}</h2>
    </div>
    <div class="flex gap-1.5 overflow-x-auto -mx-1 px-1 pb-1" role="tablist" aria-label="Admin sections">${tabs.map(t => {
      const n = t.count ? counts[t.count] : 0;
      return `<button type="button" role="tab" aria-selected="${t.id === active}" onclick="setAdminTab('${t.id}')" class="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-extrabold border ${t.id === active ? 'bg-audit-ink text-audit-accent border-audit-ink' : 'bg-white text-audit-ink border-audit-line hover:bg-gray-50'}">${t.label}${n ? `<span class="px-1.5 rounded-md bg-rose-600 text-white text-[10px] tabular-nums">${n}</span>` : ''}</button>`;
    }).join('')}</div>`;
}
function setAdminTab(tab) { adminTab = tab; refreshAdminPanel(); }
function openAdminTab(tab) {
  if (tab) adminTab = tab;
  guardLeaveAuditForm(() => switchView('admin'), Boolean(currentSession?.isEditingSavedEntry));
}
function renderAdminView() {
  const box = byId('admin-view-container'); if (!box) return;
  if (!canModerate()) {
    box.innerHTML = `<div class="bg-white rounded-2xl border border-audit-line p-5 text-sm text-audit-slate">Admin tools are only for approved admins and moderators. <button type="button" onclick="switchView('account')" class="font-bold text-audit-ink underline">Go to your account</button></div>`;
    return;
  }
  box.innerHTML = `<div id="admin-panel-slot">${buildAdminPanelHtml()}</div>`;
  if (adminFlagsState === 'idle') loadAdminFlags();
  if (isAdminUser() && adminUsersState === 'idle') loadAdminUsers();
  if (isAdminUser() && nbSugState === 'idle') loadNbSuggestions();
  if (isAdminUser() && overlapDecisionsState === 'idle') loadOverlapDecisions();
  if (feedAdmin.state === 'idle') loadFeedAdmin();
}

// ---- First sign-in: ask which language to use ----
function showLangPrompt() {
  const box = byId('lang-prompt'), opts = byId('lang-prompt-opts');
  if (!box || !opts || !window.sowI18n) return;
  opts.innerHTML = sowI18n.LANGS.map(l => `<button type="button" onclick="chooseAccountLang('${l.id}')" lang="${l.id}" class="flex items-center gap-3 w-full px-4 py-3 rounded-xl border text-left ${l.id === sowI18n.lang ? 'border-audit-ink bg-audit-accent/20' : 'border-audit-line hover:bg-gray-50'}"><span class="w-9 h-9 rounded-full ${l.id === sowI18n.lang ? 'bg-audit-accent' : 'bg-gray-100'} flex items-center justify-center text-xs font-extrabold">${l.short}</span><span class="text-sm font-extrabold text-audit-ink">${l.name}</span></button>`).join('');
  box.classList.remove('hidden');
  setTimeout(() => opts.querySelector('button')?.focus(), 30);
}
function chooseAccountLang(id) {
  byId('lang-prompt')?.classList.add('hidden');
  if (window.sowI18n && sowI18n.lang !== id) sowI18n.setLang(id);
  saveAccountLang(id);
}

// ---- Road, junction and neighbourhood names in Marathi and Hindi ----
// Names come from OpenStreetMap's name:mr and name:hi tags, looked up once per name and kept in
// this browser for 30 days. A name OpenStreetMap doesn't have stays in English unless it is made
// only of common words (Road, Marg, Nagar…), or the translation files list it.
const NAME_CACHE_KEY = 'sow_osm_names_v1';
const NAME_CACHE_DAYS = 30;
const NAME_WORDS = {
  mr: { road: 'रोड', rd: 'रोड', marg: 'मार्ग', street: 'स्ट्रीट', st: 'स्ट्रीट', lane: 'लेन', gali: 'गल्ली', nagar: 'नगर', chowk: 'चौक', station: 'स्टेशन', junction: 'जंक्शन', west: 'पश्चिम', east: 'पूर्व', north: 'उत्तर', south: 'दक्षिण', bridge: 'पूल', flyover: 'उड्डाणपूल', highway: 'महामार्ग', expressway: 'द्रुतगती मार्ग', link: 'लिंक', cross: 'क्रॉस', main: 'मुख्य', new: 'नवीन', old: 'जुना', market: 'मार्केट', circle: 'सर्कल', gate: 'गेट', park: 'पार्क', colony: 'कॉलनी', sector: 'सेक्टर', and: 'आणि', near: 'जवळ', to: 'ते', service: 'सर्व्हिस', path: 'पथ', maidan: 'मैदान', galli: 'गल्ली' },
  hi: { road: 'रोड', rd: 'रोड', marg: 'मार्ग', street: 'स्ट्रीट', st: 'स्ट्रीट', lane: 'लेन', gali: 'गली', nagar: 'नगर', chowk: 'चौक', station: 'स्टेशन', junction: 'जंक्शन', west: 'पश्चिम', east: 'पूर्व', north: 'उत्तर', south: 'दक्षिण', bridge: 'पुल', flyover: 'फ्लाईओवर', highway: 'हाईवे', expressway: 'एक्सप्रेसवे', link: 'लिंक', cross: 'क्रॉस', main: 'मुख्य', new: 'नया', old: 'पुराना', market: 'मार्केट', circle: 'सर्कल', gate: 'गेट', park: 'पार्क', colony: 'कॉलोनी', sector: 'सेक्टर', and: 'और', near: 'के पास', to: 'से', service: 'सर्विस', path: 'पथ', maidan: 'मैदान', galli: 'गली' }
};
const LETTERS = { A: 'ए', B: 'बी', C: 'सी', D: 'डी', E: 'ई', F: 'एफ', G: 'जी', H: 'एच', I: 'आय', J: 'जे', K: 'के', L: 'एल', M: 'एम', N: 'एन', O: 'ओ', P: 'पी', Q: 'क्यू', R: 'आर', S: 'एस', T: 'टी', U: 'यू', V: 'व्ही', W: 'डब्ल्यू', X: 'एक्स', Y: 'वाय', Z: 'झेड' };

function setEnglishSubtitle(name) {
  const el = byId('inspector-title-en');
  if (!el) return;
  el.dataset.enName = name || '';
  el.textContent = name || '';
  if (window.sowI18n && window.sowI18n.refreshEnglishNames) window.sowI18n.refreshEnglishNames();
}

function readNameCache() { try { return JSON.parse(localStorage.getItem(NAME_CACHE_KEY) || '{}'); } catch (_) { return {}; } }
function writeNameCache(c) { try { localStorage.setItem(NAME_CACHE_KEY, JSON.stringify(c)); } catch (_) {} }

// "SV Road" -> "एस. व्ही. रोड": only when every word is a known word or an abbreviation
function nameFromWords(name, lang) {
  const words = NAME_WORDS[lang];
  const out = [];
  for (const raw of String(name).split(/\s+/)) {
    const w = raw.replace(/[(),.]/g, '');
    if (!w) continue;
    const lw = w.toLowerCase();
    if (words[lw]) out.push(raw.replace(w, words[lw]));
    else if (/^[A-Z]{1,4}$/.test(w)) out.push(raw.replace(w, w.split('').map(c => LETTERS[c]).join('. ') + '.'));
    else if (/^\d+$/.test(w)) out.push(raw);
    else return null;
  }
  return out.join(' ');
}

const localityKey = n => String(n || '').replace(/\s*\((West|East|North|South)\)/i, ' $1').replace(/\s+/g, ' ').trim();

let namesBusy = false;
async function refreshLocalNames() {
  const lang = window.sowI18n && window.sowI18n.lang;
  if (!lang || lang === 'en' || namesBusy) return;
  namesBusy = true;
  try {
    const cache = readNameCache();
    const fresh = e => e && (Date.now() - (e.t || 0)) < NAME_CACHE_DAYS * 86400000;
    const roads = [], places = [];
    const seen = new Set();
    (allSegments || []).forEach(seg => {
      const n = String(seg.roadName || '').trim();
      const pts = Array.isArray(seg.pathCoords) ? seg.pathCoords : [];
      if (n && !seen.has(n) && !fresh(cache[n]) && pts.length) {
        seen.add(n);
        const mid = pts[Math.floor(pts.length / 2)];
        const lat = Array.isArray(mid) ? mid[0] : mid.lat, lng = Array.isArray(mid) ? mid[1] : mid.lng;
        roads.push({ name: n, lat: Number(lat), lng: Number(lng) });
      }
      const loc = localityKey(seg.locality);
      if (loc && !seen.has(loc) && !fresh(cache[loc])) { seen.add(loc); places.push(loc); }
    });
    (allJunctions || []).forEach(j => String(j.name || '').split(/\s+(?:and|&)\s+/i).forEach(part => {
      const n = part.trim();
      if (n && !seen.has(n) && !fresh(cache[n]) && j.point) { seen.add(n); roads.push({ name: n, lat: Number(j.point.lat), lng: Number(j.point.lng) }); }
    }));
    const esc = n => n.replace(/[\\"]/g, '\\$&').replace(/[.*+?^${}()|[\]]/g, '\\\\$&');
    for (let i = 0; i < roads.length + places.length; i += 40) {
      const r = roads.slice(i, i + 40), pl = i === 0 ? places.slice(0, 60) : [];
      if (!r.length && !pl.length) break;
      const q = '[out:json][timeout:25];(' +
        r.map(x => `way["highway"]["name"~"^${esc(x.name)}$",i](around:400,${x.lat.toFixed(5)},${x.lng.toFixed(5)});`).join('') +
        pl.map(n => `nwr["place"]["name"~"^${esc(n).replace(/ (West|East|North|South)$/i, ' \\\\(?$1\\\\)?')}$",i](18.85,72.75,19.50,73.25);`).join('') +
        ');out tags;';
      let els = null;
      // The main Overpass server, then a public mirror if it is busy
      for (const url of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
        try {
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), 30000);
          const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
          clearTimeout(timer);
          if (res.ok) { els = (await res.json()).elements || []; break; }
        } catch (_) {}
      }
      if (els === null) continue; // both failed: try again on a later visit instead of caching "no name"
      const now = Date.now();
      [...r.map(x => x.name), ...pl].forEach(n => {
        const key = n.toLowerCase().replace(/[()]/g, '');
        const hit = els.find(e => e.tags && String(e.tags.name || '').toLowerCase().replace(/[()]/g, '') === key && (e.tags['name:mr'] || e.tags['name:hi']));
        cache[n] = { mr: hit ? hit.tags['name:mr'] || null : null, hi: hit ? hit.tags['name:hi'] || null : null, t: now };
      });
    }
    writeNameCache(cache);
    applyLocalNames(cache);
  } finally { namesBusy = false; }
}

function applyLocalNames(cache) {
  if (!window.sowI18n || !window.sowI18n.addNames) return;
  cache = cache || readNameCache();
  const out = { mr: {}, hi: {} };
  const all = new Set();
  (allSegments || []).forEach(seg => { if (seg.roadName) all.add(String(seg.roadName).trim()); if (seg.locality) all.add(String(seg.locality).trim()); });
  (allJunctions || []).forEach(j => { if (j.name) all.add(String(j.name).trim()); });
  ['mr', 'hi'].forEach(lang => {
    const one = n => (cache[n] && cache[n][lang]) || (cache[localityKey(n)] && cache[localityKey(n)][lang]) || nameFromWords(n, lang);
    all.forEach(n => {
      let v = one(n);
      // "Hill Road and Waterfield Road": translate each road
      if (!v && /\s(?:and|&)\s/i.test(n)) {
        const parts = n.split(/\s+(?:and|&)\s+/i).map(p => one(p.trim()) || p.trim());
        if (parts.some((p, i) => p !== n.split(/\s+(?:and|&)\s+/i)[i].trim())) v = parts.join(lang === 'mr' ? ' आणि ' : ' और ');
      }
      if (v) out[lang][n] = v;
    });
  });
  window.sowI18n.addNames(out);
}
window.addEventListener('sow:lang', () => { applyLocalNames(); refreshLocalNames(); });


// =======================================================================
// ADD TO HOME SCREEN (Android, iPhone and iPad, and desktop Chrome / Edge)
// =======================================================================
let deferredInstallPrompt = null;
const isStandaloneApp = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
function refreshInstallButton() {
  const b = byId('header-install-btn');
  if (b) b.classList.toggle('hidden', isStandaloneApp());
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstallPrompt = e; refreshInstallButton(); });
window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; refreshInstallButton(); showToast('Added to your home screen.', 'success'); });
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
}
document.addEventListener('DOMContentLoaded', refreshInstallButton);

async function installWebApp() {
  if (isStandaloneApp()) { showToast('You are already using the app.', 'info'); return; }
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch (_) {}
    deferredInstallPrompt = null;
    return;
  }
  showInstallHelp();
}
function showInstallHelp() {
  const ua = navigator.userAgent || '';
  const iOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const inApp = /FBAN|FBAV|Instagram|Line\/|WhatsApp|wv\)/.test(ua);
  const shareIcon = '<svg class="inline w-4 h-4 -mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7.5 7.5L12 3l4.5 4.5M5 12v8h14v-8"></path></svg>';
  const step = (n, html) => `<div class="flex gap-3"><span class="w-6 h-6 rounded-full bg-audit-accent text-audit-ink text-xs font-extrabold flex items-center justify-center shrink-0">${n}</span><span>${html}</span></div>`;
  let html;
  if (inApp) html = step(1, 'Open this page in your phone browser (Chrome on Android, Safari on iPhone) using the ⋮ or ⋯ menu.') + step(2, 'Then choose Add to home screen from the browser menu.');
  else if (iOS) html = step(1, `<span>Tap the Share button</span> ${shareIcon} <span>at the bottom or top of Safari.</span>`) + step(2, 'Scroll down and tap Add to Home Screen.') + step(3, 'Tap Add.');
  else if (android) html = step(1, 'Tap the ⋮ menu at the top right of Chrome.') + step(2, 'Tap Add to home screen or Install app.') + step(3, 'Tap Install.');
  else html = step(1, 'In Chrome or Edge, click the install icon at the right end of the address bar, or open the ⋮ menu and choose Install.') + step(2, 'On a phone, open this site and use Add to home screen in your browser.');
  const box = byId('install-steps'); if (box) box.innerHTML = html;
  byId('install-modal')?.classList.remove('hidden');
}
function closeInstallHelp() { byId('install-modal')?.classList.add('hidden'); }


// =======================================================================
// 11c. LEADERBOARD EXTRAS: city stats, goal, your spot, streaks, champions, areas that need you
// =======================================================================
// The city goal shown on the leaderboard. Change the numbers here.
const CITY_GOAL = { target: 1000, by: '2027-01-26', label: '1,000 ratings by Republic Day' };

function allRatingsList() {
  const roads = loadSavedSubmissions().map(i => i.submission).filter(Boolean).map(s => ({ kind: 'road', id: s.submissionId, uid: s.userId ? String(s.userId) : null, at: String(s.createdAt || s.auditDate || ''), placeId: s.roadId, name: s.roadName, reviewer: String(s.reviewerName || '').trim(), locality: canonicalNeighbourhood(s.locality) || '' }));
  const jns = (typeof junctionRatings !== 'undefined' ? junctionRatings : []).map(j => ({ kind: 'junction', id: j.submissionId, uid: j.userId ? String(j.userId) : null, at: String(j.createdAt || j.auditDate || ''), placeId: j.junctionId, name: j.junctionName, reviewer: String(j.reviewerName || '').trim(), locality: canonicalNeighbourhood(j.locality) || '' }));
  return roads.concat(jns);
}
function lbPublicName(uid) {
  if (!uid) return null;
  if (leaderboardState === 'ok' && leaderboardNames) return leaderboardNames.has(uid) ? '@' + leaderboardNames.get(uid) : null;
  return null;
}
function lbStatsHtml() {
  const list = allRatingsList();
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
  const recent = list.filter(r => r.at >= weekAgo);
  const segLen = new Map((allSegments || []).map(sg => [String(sg.roadId), Number(sg.lengthMeters) || 0]));
  const roadsSet = new Set(list.filter(r => r.kind === 'road').map(r => String(r.placeId)));
  const meters = Array.from(roadsSet).reduce((a, id) => a + (segLen.get(id) || 0), 0);
  const firstSeen = (key) => { const m = new Map(); list.slice().sort((a, b) => a.at.localeCompare(b.at)).forEach(r => { const k = key(r); if (k && !m.has(k)) m.set(k, r.at); }); return m; };
  const newCount = (key) => Array.from(firstSeen(key).values()).filter(at => at >= weekAgo).length;
  const tiles = [
    { v: list.length, l: 'Ratings', d: recent.length },
    { v: roadsSet.size, l: 'Streets rated', d: newCount(r => r.kind === 'road' ? 'r' + r.placeId : null) },
    { v: new Set(list.filter(r => r.kind === 'junction').map(r => String(r.placeId))).size, l: 'Junctions rated', d: newCount(r => r.kind === 'junction' ? 'j' + r.placeId : null) },
    { v: formatKm(meters), l: 'Walked and rated', d: null },
    { v: new Set(list.map(r => r.locality).filter(Boolean)).size, l: 'Neighbourhoods', d: newCount(r => r.locality || null) },
    { v: new Set(list.map(r => r.uid).filter(Boolean)).size, l: 'People with an account', d: newCount(r => r.uid) }
  ];
  const pct = Math.min(100, Math.round(list.length / CITY_GOAL.target * 100));
  const daysLeft = Math.ceil((new Date(CITY_GOAL.by + 'T23:59:59') - Date.now()) / 864e5);
  return `<div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-4">
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">${tiles.map(t => `<div class="rounded-xl bg-gray-50 border border-gray-100 px-3 py-2.5">
          <div class="text-xl sm:text-2xl font-extrabold text-audit-ink tabular-nums leading-tight">${typeof t.v === 'number' ? t.v.toLocaleString('en-IN') : t.v}</div>
          <div class="text-[10px] font-bold uppercase tracking-wider text-audit-muted">${t.l}</div>
          ${t.d ? `<div class="text-[11px] font-bold text-emerald-700 tabular-nums">+${t.d} this week</div>` : ''}
        </div>`).join('')}</div>
      <div>
        <div class="flex items-baseline justify-between gap-2 flex-wrap">
          <div class="text-sm font-extrabold text-audit-ink">City goal: ${escapeHtml(CITY_GOAL.label)}</div>
          <div class="text-xs font-bold text-audit-slate tabular-nums">${list.length.toLocaleString('en-IN')} of ${CITY_GOAL.target.toLocaleString('en-IN')}${daysLeft > 0 ? ` · ${daysLeft} days left` : ''}</div>
        </div>
        <div class="mt-1.5 h-3 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuemin="0" aria-valuemax="${CITY_GOAL.target}" aria-valuenow="${list.length}" aria-label="City goal">
          <div class="h-full rounded-full bg-audit-accent" style="width:${Math.max(pct, 2)}%"></div>
        </div>
      </div>
    </div>`;
}

// Weeks in a row (Monday to Sunday) with at least one rating, ending this week or last week
function weeklyStreak(uid) {
  const weekStart = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.getTime(); };
  const weeks = new Set(allRatingsList().filter(r => r.uid === uid && r.at).map(r => weekStart(r.at)));
  if (!weeks.size) return 0;
  const W = 7 * 864e5;
  let cur = weekStart(Date.now());
  if (!weeks.has(cur)) cur -= W;
  let n = 0;
  while (weeks.has(cur)) { n += 1; cur -= W; }
  return n;
}
function lbMeHtml() {
  const me = currentUserId();
  if (!me) {
    return `<div class="rounded-2xl bg-audit-ink text-white px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div><div class="text-sm font-extrabold">Get on the board</div><div class="text-xs text-white/70">Create a free account and every rating you make counts here.</div></div>
        <button type="button" onclick="accountAuthTab = 'signup'; switchView('account')" class="px-4 py-2 rounded-xl bg-audit-accent text-audit-ink text-xs font-extrabold">Create account</button>
      </div>`;
  }
  const rows = leaderboardVisibleRows();
  const idx = rows.findIndex(r => r.uid === me);
  const streak = weeklyStreak(me);
  const streakHtml = streak >= 1 ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full ${streak >= 2 ? 'bg-orange-100 text-orange-900' : 'bg-gray-100 text-audit-slate'} text-xs font-extrabold"><span aria-hidden="true">🔥</span>${streak === 1 ? '1 week streak' : `${streak} week streak`}</span>` : '';
  if (idx < 0) {
    return `<div class="rounded-2xl bg-white border border-audit-line px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div><div class="text-sm font-extrabold text-audit-ink">${leaderboardPeriod === 'month' ? 'You have no ratings this month yet' : 'You are not on the board yet'}</div><div class="text-xs text-audit-muted">Rate a street or junction near you to get a rank.</div></div>
        <div class="flex items-center gap-2">${streakHtml}<button type="button" onclick="switchAppMode('audit'); maybeAskRateKind();" class="px-4 py-2 rounded-xl bg-audit-accent text-audit-ink text-xs font-extrabold">Rate now</button></div>
      </div>`;
  }
  const row = rows[idx], above = idx > 0 ? rows[idx - 1] : null;
  const key = leaderboardSort;
  const val = r => key === 'km' ? r.meters : key === 'audits' ? r.audits : key === 'junctions' ? r.junctions : r.roads;
  let next = '';
  if (above) {
    const gap = val(above) - val(row);
    const unit = key === 'km' ? null : key === 'audits' ? ['rating', 'ratings'] : key === 'junctions' ? ['junction', 'junctions'] : ['road', 'roads'];
    next = unit
      ? `${gap + 1} more ${gap + 1 === 1 ? unit[0] : unit[1]} to pass <span data-no-i18n>${escapeHtml(above.name)}</span>`
      : `${formatKm(gap + 100)} more to pass <span data-no-i18n>${escapeHtml(above.name)}</span>`;
  } else next = 'You are at the top. Keep going!';
  return `<div class="rounded-2xl bg-white border-2 border-audit-ink px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <span class="w-12 h-12 rounded-full bg-audit-accent text-audit-ink flex items-center justify-center text-lg font-extrabold tabular-nums">#${row.rank}</span>
        <div><div class="text-sm font-extrabold text-audit-ink">Your rank ${leaderboardPeriod === 'month' ? 'this month' : ''}</div><div class="text-xs text-audit-slate">${next}</div></div>
      </div>
      <div class="flex items-center gap-2 flex-wrap">${streakHtml}
        <button type="button" onclick="shareMyRank()" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-audit-ink text-audit-accent text-xs font-extrabold"><svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7.5 7.5L12 3l4.5 4.5M5 13v6h14v-6"></path></svg><span>Share my rank</span></button>
      </div>
    </div>`;
}
function shareMyRank() {
  const me = currentUserId(); if (!me) return;
  const row = leaderboardVisibleRows().find(r => r.uid === me); if (!row) return;
  const T = x => (window.sowI18n && window.sowI18n.t) ? window.sowI18n.t(x) : x;
  const base = /^https?:/.test(location.protocol) ? location.origin + location.pathname : 'https://sow.walkingproject.org/';
  const url = base + '?view=leaderboard';
  const streak = weeklyStreak(me);
  const lines = [`🏆 ${T(leaderboardPeriod === 'month' ? `I'm #${row.rank} this month on the Mumbai State of Walking Dashboard` : `I'm #${row.rank} on the Mumbai State of Walking Dashboard`)}`,
    `🛣️ ${T(`${row.roads} roads`)} · ${formatKm(row.meters)}${row.junctions ? ` · ✖️ ${T(`${row.junctions} junctions`)}` : ''}`];
  if (streak >= 2) lines.push(`🔥 ${T(`${streak} week streak`)}`);
  lines.push('', T('Rate a street or junction near you:'), url);
  lastShare = { text: lines.join('\n'), url };
  shareRating('native');
}

function lbChampionsHtml() {
  const by = new Map();
  allRatingsList().forEach(r => {
    if (!r.locality) return;
    if (!by.has(r.locality)) by.set(r.locality, { total: 0, users: new Map() });
    const g = by.get(r.locality); g.total += 1;
    if (r.uid && lbPublicName(r.uid)) g.users.set(r.uid, (g.users.get(r.uid) || 0) + 1);
  });
  const rows = Array.from(by.entries()).map(([name, g]) => {
    const top = Array.from(g.users.entries()).sort((a, b) => b[1] - a[1])[0];
    return { name, total: g.total, uid: top ? top[0] : null, count: top ? top[1] : 0 };
  }).filter(r => r.uid).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)).slice(0, 12);
  if (!rows.length) return '';
  return `<div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-2">
      <div><span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Neighbourhood champions</span>
        <h3 class="text-sm sm:text-base font-bold text-audit-ink">Who has rated each area the most</h3></div>
      <ul class="divide-y divide-gray-100">${rows.map(r => `<li class="flex items-center justify-between gap-3 py-2">
          <div class="min-w-0"><div class="text-sm font-bold text-audit-ink truncate">${escapeHtml(r.name)}</div><div class="text-[11px] text-audit-muted tabular-nums">${r.total} rating${r.total === 1 ? '' : 's'} in all</div></div>
          <button type="button" onclick="openContributor('${escapeAttr(r.uid)}')" class="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-audit-accent/20 hover:bg-audit-accent/40 text-xs font-extrabold text-audit-ink"><span aria-hidden="true">👑</span><span data-no-i18n>${escapeHtml(lbPublicName(r.uid))}</span><span class="tabular-nums text-audit-slate">${r.count}</span></button>
        </li>`).join('')}</ul>
    </div>`;
}

function lbNeedsHtml() {
  const list = allRatingsList();
  const by = new Map();
  list.forEach(r => { if (!r.locality) return; const g = by.get(r.locality) || { n: 0, last: '', place: null }; g.n += 1; if (r.at >= g.last) { g.last = r.at; g.place = r; } by.set(r.locality, g); });
  const sixMonths = new Date(Date.now() - 182 * 864e5).toISOString();
  const thin = Array.from(by.entries()).map(([name, g]) => ({ name, ...g }))
    .filter(g => g.n <= 2 || g.last < sixMonths)
    .sort((a, b) => a.n - b.n || a.last.localeCompare(b.last)).slice(0, 8);
  const none = (NEIGHBOURHOOD_FLAT || []).filter(n => !by.has(n.name)).map(n => n.name);
  if (!thin.length && !none.length) return '';
  const day = Math.floor(Date.now() / 864e5), start = none.length ? (day * 7) % none.length : 0;
  const pick = none.slice(start).concat(none.slice(0, start)).slice(0, 6); // a different few each day
  return `<div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-2">
      <div><span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Areas that need you</span>
        <h3 class="text-sm sm:text-base font-bold text-audit-ink">Few or old ratings</h3></div>
      ${thin.length ? `<ul class="divide-y divide-gray-100">${thin.map(g => `<li class="flex items-center justify-between gap-3 py-2">
          <div class="min-w-0"><div class="text-sm font-bold text-audit-ink truncate">${escapeHtml(g.name)}</div><div class="text-[11px] text-audit-muted">${g.n === 1 ? 'Only 1 rating' : g.n === 2 ? 'Only 2 ratings' : `${g.n} ratings`}${g.last < sixMonths ? ' · last over 6 months ago' : ''}</div></div>
          <button type="button" onclick="openPlace('${g.place.kind}', '${escapeAttr(String(g.place.placeId))}')" class="shrink-0 px-3 py-1.5 rounded-xl bg-audit-accent text-audit-ink text-xs font-extrabold">Rate here</button>
        </li>`).join('')}</ul>` : ''}
      ${none.length ? `<div class="rounded-xl bg-gray-50 px-3 py-2.5 text-xs text-audit-slate"><strong class="text-audit-ink">${none.length} neighbourhoods have no ratings yet</strong>, such as <span data-no-i18n>${pick.map(escapeHtml).join(', ')}</span>. <button type="button" onclick="switchAppMode('audit'); maybeAskRateKind();" class="font-bold text-audit-ink underline">Be the first</button></div>` : ''}
    </div>`;
}

// ---- Sponsor banners on the leaderboard page (managed in Admin tools > Sponsors) ----
// Every banner is shown at the same shape on every screen: 3 wide by 1 tall (1200 x 400 pixels).
const SPONSOR_W = 1200, SPONSOR_H = 400, SPONSOR_MAX_BYTES = 1024 * 1024;
let sponsorState = 'idle';          // idle | loading | ok | missing | error
let sponsorAds = [];
let sponsorIdx = 0;
let sponsorTimer = null;
function sponsorImageUrl(path) {
  try { return supabaseClient.storage.from('sponsors').getPublicUrl(path).data.publicUrl; } catch (_) { return ''; }
}
function sponsorIsLive(ad) {
  const today = new Date().toISOString().slice(0, 10);
  return ad.active && (!ad.starts_on || ad.starts_on <= today) && (!ad.ends_on || ad.ends_on >= today);
}
async function loadSponsors() {
  if (!isSupabaseReady()) { sponsorState = 'missing'; refreshSponsor(); return; }
  sponsorState = 'loading';
  try {
    const { data, error } = await withTimeout(supabaseClient.from('sponsor_ads').select('*').order('sort', { ascending: true }).order('id', { ascending: true }), 15000, 'Sponsors');
    if (error) throw error;
    sponsorAds = data || [];
    sponsorState = 'ok';
  } catch (err) {
    sponsorState = /sponsor_ads|does not exist|schema cache|relation/i.test(String(err?.message || '')) ? 'missing' : 'error';
    sponsorAds = [];
  }
  refreshSponsor();
  if (currentView === 'admin') refreshAdminPanel();
}
function liveSponsors() { return sponsorAds.filter(sponsorIsLive); }
function refreshSponsor() { const el = byId('lb-sponsor-slot'); if (el) el.innerHTML = lbSponsorHtml(); startSponsorRotation(); }
function startSponsorRotation() {
  clearInterval(sponsorTimer); sponsorTimer = null;
  if (liveSponsors().length > 1) sponsorTimer = setInterval(() => {
    if (currentView !== 'leaderboard' || !byId('lb-sponsor-slot')) { clearInterval(sponsorTimer); sponsorTimer = null; return; }
    showSponsor(sponsorIdx + 1);
  }, 8000);
}
function showSponsor(i) {
  const n = liveSponsors().length; if (!n) return;
  sponsorIdx = ((i % n) + n) % n;
  const el = byId('lb-sponsor-slot'); if (el) el.innerHTML = lbSponsorHtml();
}
function lbSponsorHtml() {
  const ads = liveSponsors();
  const box = 'relative block w-full rounded-2xl overflow-hidden';
  if (!ads.length) {
    return `<a href="mailto:info@walkingproject.org?subject=${encodeURIComponent('Sponsoring Mumbai State of Walking')}" class="${box} border-2 border-dashed border-gray-300 bg-white/60 hover:bg-white hover:border-audit-ink transition" style="aspect-ratio:${SPONSOR_W}/${SPONSOR_H}">
        <span class="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
          <span class="block text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Your ad here</span>
          <span class="block mt-1 text-sm sm:text-xl font-extrabold text-audit-ink">Sponsor us by having your advertisement run here</span>
          <span class="block mt-1 text-[11px] sm:text-xs text-audit-slate">Banner ${SPONSOR_W} × ${SPONSOR_H} px · Write to info@walkingproject.org</span>
        </span>
      </a>`;
  }
  const ad = ads[sponsorIdx % ads.length];
  const img = `<img src="${escapeAttr(sponsorImageUrl(ad.image_path))}" alt="${escapeAttr(ad.alt_text || ad.name)}" width="${SPONSOR_W}" height="${SPONSOR_H}" loading="lazy" class="absolute inset-0 w-full h-full object-cover" />`;
  const label = '<span class="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/55 text-white text-[10px] font-bold uppercase tracking-wider">Sponsor</span>';
  const dots = ads.length > 1 ? `<span class="absolute bottom-2 right-2 flex gap-1.5">${ads.map((x, i) => `<button type="button" onclick="event.preventDefault(); event.stopPropagation(); showSponsor(${i}); startSponsorRotation();" aria-label="Sponsor ${i + 1}" class="w-2.5 h-2.5 rounded-full ${i === sponsorIdx % ads.length ? 'bg-white' : 'bg-white/50'} shadow"></button>`).join('')}</span>` : '';
  const inner = img + label + dots;
  return ad.link_url
    ? `<a href="${escapeAttr(ad.link_url)}" target="_blank" rel="noopener sponsored" class="${box} bg-gray-100" style="aspect-ratio:${SPONSOR_W}/${SPONSOR_H}" title="${escapeAttr(ad.name)}">${inner}</a>`
    : `<div class="${box} bg-gray-100" style="aspect-ratio:${SPONSOR_W}/${SPONSOR_H}">${inner}</div>`;
}

// ---- Admin tools: the Sponsors tab ----
let sponsorDraft = null;            // { file, url, w, h }
function sponsorsAdminHtml() {
  if (sponsorState === 'idle') { setTimeout(loadSponsors, 0); return '<div class="py-4 text-xs text-audit-muted">Loading…</div>'; }
  if (sponsorState === 'loading') return '<div class="py-4 flex items-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Loading…</div>';
  if (sponsorState === 'missing') return '<div class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">Sponsor banners are not set up yet. Run <strong>supabase-sponsors.sql</strong> in the Supabase SQL editor.</div>';
  if (sponsorState === 'error') return '<div class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950">Could not load sponsors. <button type="button" onclick="loadSponsors()" class="font-bold underline">Try again</button></div>';
  const input = 'w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-audit-ink focus:outline-none focus:ring-2 focus:ring-audit-accent';
  const btn = (label, on, cls = 'bg-gray-100 text-audit-ink hover:bg-gray-200') => `<button type="button" onclick="${on}" class="px-2.5 py-1 rounded-lg text-[11px] font-bold ${cls}">${label}</button>`;
  const status = ad => sponsorIsLive(ad) ? '<span class="px-1.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-extrabold">Showing</span>'
    : !ad.active ? '<span class="px-1.5 rounded bg-gray-200 text-audit-slate text-[10px] font-extrabold">Off</span>'
    : '<span class="px-1.5 rounded bg-amber-100 text-amber-900 text-[10px] font-extrabold">Outside its dates</span>';
  const list = sponsorAds.length ? sponsorAds.map((ad, i) => `<div class="flex flex-col sm:flex-row gap-3 rounded-xl border border-audit-line p-3">
      <img src="${escapeAttr(sponsorImageUrl(ad.image_path))}" alt="" class="w-full sm:w-48 rounded-lg bg-gray-100 object-cover shrink-0" style="aspect-ratio:${SPONSOR_W}/${SPONSOR_H}" />
      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex items-center gap-2 flex-wrap"><span class="text-sm font-extrabold text-audit-ink">${escapeHtml(ad.name)}</span>${status(ad)}</div>
        <div class="text-[11px] text-audit-slate break-all">${ad.link_url ? escapeHtml(ad.link_url) : 'No link'}</div>
        <div class="text-[11px] text-audit-muted">${ad.starts_on || ad.ends_on ? `${ad.starts_on ? 'From ' + escapeHtml(ad.starts_on) : ''}${ad.starts_on && ad.ends_on ? ' · ' : ''}${ad.ends_on ? 'Until ' + escapeHtml(ad.ends_on) : ''}` : 'No end date'}</div>
        <div class="flex flex-wrap gap-1.5 pt-1">
          ${btn(ad.active ? 'Turn off' : 'Turn on', `setSponsorActive(${ad.id}, ${ad.active ? 'false' : 'true'})`)}
          ${i > 0 ? btn('Move up', `moveSponsor(${ad.id}, -1)`) : ''}${i < sponsorAds.length - 1 ? btn('Move down', `moveSponsor(${ad.id}, 1)`) : ''}
          ${btn('Remove', `removeSponsor(${ad.id})`, 'bg-rose-50 text-rose-800 hover:bg-rose-100')}
        </div>
      </div>
    </div>`).join('') : '<div class="text-xs text-audit-muted">No banners yet. The leaderboard shows the "Your ad here" card until you add one.</div>';
  return `<div class="space-y-5">
      <div class="space-y-2">
        <div class="text-xs font-extrabold text-audit-ink">Add a banner</div>
        <p class="text-[11px] text-audit-slate">Ask the sponsor for an image exactly <strong>${SPONSOR_W} × ${SPONSOR_H} pixels</strong> (or a larger image of the same 3 : 1 shape), as PNG, JPG or WebP, up to 1 MB. It is shown at this shape on every screen, so keep words large and away from the edges. When more than one banner is on, they take turns every 8 seconds.</p>
        <form onsubmit="submitSponsor(event)" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label class="text-[11px] font-bold text-audit-slate">Sponsor name<input id="sp-name" required maxlength="80" class="${input} mt-1" /></label>
          <label class="text-[11px] font-bold text-audit-slate">Link (https://…)<input id="sp-link" type="url" pattern="https://.*" maxlength="500" placeholder="https://" class="${input} mt-1" /></label>
          <label class="text-[11px] font-bold text-audit-slate sm:col-span-2">Description for screen readers<input id="sp-alt" maxlength="160" placeholder="What the banner says" class="${input} mt-1" /></label>
          <label class="text-[11px] font-bold text-audit-slate">Show from (optional)<input id="sp-start" type="date" class="${input} mt-1" /></label>
          <label class="text-[11px] font-bold text-audit-slate">Show until (optional)<input id="sp-end" type="date" class="${input} mt-1" /></label>
          <label class="text-[11px] font-bold text-audit-slate sm:col-span-2">Banner image<input id="sp-file" type="file" accept="image/png,image/jpeg,image/webp" required onchange="pickSponsorImage(this)" class="${input} mt-1" /></label>
          <div id="sp-preview" class="sm:col-span-2">${sponsorDraft ? `<img src="${sponsorDraft.url}" alt="" class="w-full rounded-xl object-cover" style="aspect-ratio:${SPONSOR_W}/${SPONSOR_H}" /><div class="text-[11px] text-emerald-800 mt-1">${sponsorDraft.w} × ${sponsorDraft.h} px · looks right</div>` : ''}</div>
          <div class="sm:col-span-2"><button id="sp-save" type="submit" class="px-4 py-2 rounded-xl bg-audit-accent text-audit-ink text-xs font-extrabold disabled:opacity-50">Add banner</button></div>
        </form>
      </div>
      <div class="space-y-2"><div class="flex items-center justify-between"><div class="text-xs font-extrabold text-audit-ink">Banners</div>${btn('Refresh', 'loadSponsors()')}</div>${list}</div>
    </div>`;
}
function pickSponsorImage(input) {
  const file = input.files && input.files[0];
  const prev = byId('sp-preview');
  sponsorDraft = null;
  if (!file) { if (prev) prev.innerHTML = ''; return; }
  const bad = msg => { if (prev) prev.innerHTML = `<div class="text-[11px] text-rose-800 font-bold">${msg}</div>`; input.value = ''; };
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return bad('Use a PNG, JPG or WebP image.');
  if (file.size > SPONSOR_MAX_BYTES) return bad('The image is over 1 MB. Ask for a smaller file.');
  const url = URL.createObjectURL(file);
  const im = new Image();
  im.onload = () => {
    const w = im.naturalWidth, h = im.naturalHeight;
    if (w < SPONSOR_W || h < SPONSOR_H) return bad(`The image is ${w} × ${h} px. It needs to be at least ${SPONSOR_W} × ${SPONSOR_H} px.`);
    if (Math.abs(w / h - SPONSOR_W / SPONSOR_H) > 0.01) return bad(`The image is ${w} × ${h} px, which is not 3 : 1. It needs to be ${SPONSOR_W} × ${SPONSOR_H} px.`);
    sponsorDraft = { file, url, w, h };
    if (prev) prev.innerHTML = `<img src="${url}" alt="" class="w-full rounded-xl object-cover" style="aspect-ratio:${SPONSOR_W}/${SPONSOR_H}" /><div class="text-[11px] text-emerald-800 mt-1">${w} × ${h} px · looks right</div>`;
  };
  im.onerror = () => bad('Could not read this image.');
  im.src = url;
}
async function submitSponsor(e) {
  e?.preventDefault?.();
  if (!isAdminUser() || !sponsorDraft) { showBanner('Choose a banner image first.', 'warn', 4000); return; }
  const name = String(byId('sp-name')?.value || '').trim();
  const link = String(byId('sp-link')?.value || '').trim();
  if (link && !/^https:\/\//i.test(link)) { showBanner('The link must start with https://', 'warn', 4000); return; }
  const btn = byId('sp-save'); if (btn) btn.disabled = true;
  const ext = sponsorDraft.file.type === 'image/png' ? 'png' : sponsorDraft.file.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  try {
    const up = await supabaseClient.storage.from('sponsors').upload(path, sponsorDraft.file, { contentType: sponsorDraft.file.type, upsert: false });
    if (up.error) throw up.error;
    const nextSort = sponsorAds.reduce((m, a) => Math.max(m, Number(a.sort) || 0), 0) + 1;
    const { error } = await supabaseClient.from('sponsor_ads').insert({
      name, image_path: path, link_url: link || null, alt_text: String(byId('sp-alt')?.value || '').trim() || null,
      starts_on: byId('sp-start')?.value || null, ends_on: byId('sp-end')?.value || null, sort: nextSort, active: true
    });
    if (error) { await supabaseClient.storage.from('sponsors').remove([path]).catch(() => {}); throw error; }
    sponsorDraft = null;
    showToast('Banner added.', 'success');
    await loadSponsors();
  } catch (err) {
    showBanner(`Could not add the banner: ${err?.message || err}`, 'warn', 6000);
  } finally { const b = byId('sp-save'); if (b) b.disabled = false; }
}
async function setSponsorActive(id, active) {
  const { error } = await supabaseClient.from('sponsor_ads').update({ active }).eq('id', id);
  if (error) { showBanner('Could not change the banner.', 'warn', 4000); return; }
  loadSponsors();
}
async function moveSponsor(id, dir) {
  const i = sponsorAds.findIndex(a => a.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= sponsorAds.length) return;
  const a = sponsorAds[i], b = sponsorAds[j];
  const sa = Number(a.sort) || i, sb = Number(b.sort) || j;
  const r1 = await supabaseClient.from('sponsor_ads').update({ sort: sb === sa ? sa + dir : sb }).eq('id', a.id);
  const r2 = await supabaseClient.from('sponsor_ads').update({ sort: sa }).eq('id', b.id);
  if (r1.error || r2.error) showBanner('Could not change the order.', 'warn', 4000);
  loadSponsors();
}
async function removeSponsor(id) {
  const ad = sponsorAds.find(a => a.id === id); if (!ad) return;
  if (!confirm(`Remove the ${ad.name} banner? The image is deleted too.`)) return;
  const { error } = await supabaseClient.from('sponsor_ads').delete().eq('id', id);
  if (error) { showBanner('Could not remove the banner.', 'warn', 4000); return; }
  await supabaseClient.storage.from('sponsors').remove([ad.image_path]).catch(() => {});
  loadSponsors();
}

function openPlace(kind, id) {
  if (kind === 'junction') focusJunctionOnMap(Number(id));
  else showContributorRoad(id);
}

// =======================================================================
// 11d. THE WALKING FEED: short posts (up to 300 characters) and automatic updates
// =======================================================================
const FEED_MAX = 300;
let feedState = 'idle';            // idle | loading | ok | missing | error
let feedPosts = [];
let feedReactions = new Map();     // postId -> Set(userId)
let feedShowCount = 25;
let feedPlace = '';
let feedBusy = false;
let feedAdmin = { reports: [], hidden: [], mutes: [], state: 'idle' };

function feedAgo(iso) {
  const t = Date.parse(iso); if (!Number.isFinite(t)) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24); if (d < 30) return d === 1 ? '1 day ago' : `${d} days ago`;
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
async function loadFeed() {
  if (!isSupabaseReady()) { feedState = 'missing'; refreshFeed(); return; }
  feedState = 'loading'; refreshFeed();
  try {
    const { data, error } = await withTimeout(supabaseClient.from('feed_posts').select('id,user_id,username,body,place_kind,place_id,place_name,created_at,hidden').order('created_at', { ascending: false }).limit(200), 15000, 'Feed');
    if (error) throw error;
    feedPosts = data || [];
    const ids = feedPosts.map(p => p.id);
    feedReactions = new Map();
    if (ids.length) {
      const { data: rx } = await supabaseClient.from('feed_reactions').select('post_id,user_id').in('post_id', ids);
      (rx || []).forEach(r => { if (!feedReactions.has(r.post_id)) feedReactions.set(r.post_id, new Set()); feedReactions.get(r.post_id).add(String(r.user_id)); });
    }
    feedState = 'ok';
  } catch (err) {
    feedState = /feed_posts|does not exist|schema cache|relation/i.test(String(err?.message || '')) ? 'missing' : 'error';
  }
  refreshFeed();
}
function refreshFeed() { const el = byId('feed-slot'); if (el) el.innerHTML = feedHtml(); }

// Automatic updates made from the ratings: new ratings, milestones, neighbourhood counts
function feedAutoItems() {
  const list = allRatingsList().filter(r => r.at).sort((a, b) => a.at.localeCompare(b.at));
  const since = new Date(Date.now() - 60 * 864e5).toISOString();
  const items = [];
  const perUser = new Map(), perArea = new Map();
  const STEPS = [1, 5, 10, 25, 50, 100, 250, 500];
  const AREA_STEPS = [10, 25, 50, 100];
  list.forEach(r => {
    const name = lbPublicName(r.uid);
    if (r.uid) {
      const n = (perUser.get(r.uid) || 0) + 1; perUser.set(r.uid, n);
      if (name && r.at >= since && STEPS.includes(n) && n > 1) items.push({ type: 'milestone', at: r.at, name, uid: r.uid, n });
    }
    if (r.locality) {
      const n = (perArea.get(r.locality) || 0) + 1; perArea.set(r.locality, n);
      if (r.at >= since && AREA_STEPS.includes(n)) items.push({ type: 'area', at: r.at, area: r.locality, n });
    }
    // the account's public username; otherwise the reviewer name typed on the rating (already shown with it)
    if (r.at >= since) items.push({ type: 'rating', at: r.at, name: name || r.reviewer || null, uid: name ? r.uid : null, r });
  });
  // keep the feed readable: at most 30 rating updates
  const ratings = items.filter(i => i.type === 'rating').slice(-30);
  return items.filter(i => i.type !== 'rating').concat(ratings);
}
function feedItemHtml(it) {
  const time = `<span class="text-[11px] text-audit-muted">${escapeHtml(feedAgo(it.at))}</span>`;
  const who = (name, uid) => name && uid ? `<button type="button" onclick="openContributor('${escapeAttr(uid)}')" class="font-extrabold text-audit-ink hover:underline" data-no-i18n>${escapeHtml(name)}</button>` : name ? `<span class="font-extrabold text-audit-ink" data-no-i18n>${escapeHtml(name)}</span>` : '<span class="font-extrabold text-audit-ink">Someone</span>';
  const auto = (icon, html) => `<li class="flex gap-3 py-3"><span class="w-9 h-9 rounded-full bg-gray-100 flex items-center justify-center text-base shrink-0" aria-hidden="true">${icon}</span><div class="min-w-0 text-sm text-audit-slate">${html} <div>${time}</div></div></li>`;
  if (it.type === 'rating') {
    const r = it.r;
    return auto(r.kind === 'junction' ? '✖️' : '🛣️', `${who(it.name, it.uid)} <span>${r.kind === 'junction' ? 'rated a junction' : 'rated a street'}</span> <button type="button" onclick="openPlace('${r.kind}', '${escapeAttr(String(r.placeId))}')" class="font-bold text-audit-ink underline decoration-dotted" data-no-i18n>${escapeHtml(r.name || '')}</button>${r.locality ? ` <span class="text-audit-muted" data-no-i18n>· ${escapeHtml(r.locality)}</span>` : ''}`);
  }
  if (it.type === 'milestone') return auto('🏅', `${who(it.name, it.uid)} <span>reached ${it.n} ratings</span>`);
  if (it.type === 'area') return auto('📍', `<strong class="text-audit-ink" data-no-i18n>${escapeHtml(it.area)}</strong> <span>now has ${it.n} ratings</span>`);
  // a post someone wrote
  const p = it.p, me = currentUserId();
  const rx = feedReactions.get(p.id) || new Set();
  const mine = me && rx.has(me);
  const own = me && String(p.user_id) === me;
  return `<li class="flex gap-3 py-3 ${p.hidden ? 'opacity-60' : ''}">
      <span class="w-9 h-9 rounded-full bg-audit-accent text-audit-ink flex items-center justify-center text-sm font-extrabold shrink-0" aria-hidden="true">${escapeHtml(((p.username || '?')[0] || '?').toUpperCase())}</span>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5 flex-wrap text-sm">
          ${who(p.username ? '@' + p.username : null, String(p.user_id))}
          ${p.place_name ? `<span class="text-audit-muted" aria-hidden="true">📍</span><button type="button" onclick="openPlace('${p.place_kind === 'junction' ? 'junction' : 'road'}', '${escapeAttr(String(p.place_id || ''))}')" class="font-bold text-audit-ink underline decoration-dotted" data-no-i18n>${escapeHtml(p.place_name)}</button>` : ''}
          <span class="text-audit-muted">·</span>${time}
          ${p.hidden ? '<span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 text-[10px] font-extrabold">Hidden</span>' : ''}
        </div>
        <p class="mt-0.5 text-sm text-audit-ink whitespace-pre-wrap break-words" data-no-i18n>${escapeHtml(p.body)}</p>
        <div class="mt-1.5 flex items-center gap-3 text-xs">
          <button type="button" onclick="toggleFeedReaction(${Number(p.id)})" aria-pressed="${mine ? 'true' : 'false'}" title="I walked this too" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${mine ? 'bg-audit-accent text-audit-ink' : 'bg-gray-100 text-audit-slate hover:bg-gray-200'} font-bold"><span aria-hidden="true">👣</span><span>Same here</span>${rx.size ? `<span class="tabular-nums">${rx.size}</span>` : ''}</button>
          ${own ? `<button type="button" onclick="deleteFeedPost(${Number(p.id)})" class="text-audit-muted hover:text-rose-700 font-bold">Delete</button>` : me ? `<button type="button" onclick="reportFeedPost(${Number(p.id)})" class="text-audit-muted hover:text-rose-700 font-bold">Report</button>` : ''}
          ${canModerate() && !own ? `<button type="button" onclick="setFeedHidden(${Number(p.id)}, ${p.hidden ? 'false' : 'true'})" class="text-audit-muted hover:text-audit-ink font-bold">${p.hidden ? 'Show' : 'Hide'}</button>` : ''}
        </div>
      </div>
    </li>`;
}
function feedPlaceOptions() {
  const me = currentUserId(); if (!me) return [];
  const seen = new Set(), out = [];
  allRatingsList().filter(r => r.uid === me).sort((a, b) => b.at.localeCompare(a.at)).forEach(r => {
    const k = r.kind + ':' + r.placeId; if (seen.has(k) || !r.name) return; seen.add(k);
    out.push({ value: k, label: r.name + (r.locality ? ' · ' + r.locality : ''), kind: r.kind, id: String(r.placeId), name: r.name });
  });
  return out.slice(0, 25);
}
function feedComposeHtml() {
  if (!isSignedIn()) return `<div class="rounded-xl bg-gray-50 px-3.5 py-3 text-xs text-audit-slate"><button type="button" onclick="accountAuthTab = 'signin'; switchView('account')" class="font-bold text-audit-ink underline">Sign in</button> to post about a walk, a fix you spotted or a problem on your street.</div>`;
  if (feedState === 'missing') return '';
  const opts = feedPlaceOptions();
  return `<form onsubmit="submitFeedPost(event)" class="space-y-2">
      <textarea id="feed-text" maxlength="${FEED_MAX}" rows="3" placeholder="What did you notice on your walk?" oninput="updateFeedCount()"
        class="w-full rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-audit-ink placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-audit-accent resize-y"></textarea>
      <div class="flex flex-wrap items-center gap-2 justify-between">
        <select id="feed-place" onchange="feedPlace = this.value" class="min-w-0 max-w-[60%] rounded-xl border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-audit-ink">
          <option value="">Not about a place</option>
          ${opts.map(o => `<option value="${escapeAttr(o.value)}"${o.value === feedPlace ? ' selected' : ''} data-no-i18n>${escapeHtml(o.label)}</option>`).join('')}
        </select>
        <div class="flex items-center gap-2"><span id="feed-count" class="text-[11px] text-audit-muted tabular-nums">0 / ${FEED_MAX}</span>
          <button id="feed-post-btn" type="submit" class="px-4 py-1.5 rounded-xl bg-audit-accent text-audit-ink text-xs font-extrabold disabled:opacity-50">Post</button></div>
      </div>
      <p class="text-[11px] text-audit-muted">Posts are public, with your username. No links, no personal details about others, nothing offensive.</p>
    </form>`;
}
function updateFeedCount() {
  const t = byId('feed-text'), c = byId('feed-count'); if (!t || !c) return;
  c.textContent = `${t.value.length} / ${FEED_MAX}`;
  c.className = 'text-[11px] tabular-nums ' + (t.value.length > FEED_MAX - 20 ? 'text-rose-700 font-bold' : 'text-audit-muted');
}
function feedHtml() {
  const posts = (feedState === 'ok' ? feedPosts : []).filter(p => !p.hidden || canModerate() || String(p.user_id) === currentUserId()).map(p => ({ type: 'post', at: p.created_at, p }));
  const items = posts.concat(feedAutoItems()).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const shown = items.slice(0, feedShowCount);
  const note = feedState === 'missing' && isAdminUser() ? '<div class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">Posting is off until <strong>supabase-feed.sql</strong> is run in Supabase. Automatic updates still show.</div>' : '';
  return `<div class="bg-white rounded-2xl border border-audit-line shadow-xs p-4 sm:p-5 space-y-3">
      <div class="flex items-center justify-between gap-2"><div><span class="text-[11px] font-extrabold uppercase tracking-wider text-audit-muted">Walking feed</span>
        <h3 class="text-sm sm:text-base font-bold text-audit-ink">What people are seeing on Mumbai's streets</h3></div>
        <button type="button" onclick="loadFeed()" class="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-[11px] font-bold text-audit-ink">Refresh</button></div>
      ${note}
      ${feedComposeHtml()}
      ${feedState === 'loading' && !feedPosts.length ? '<div class="py-4 flex items-center justify-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Loading…</div>' : ''}
      ${shown.length ? `<ul class="divide-y divide-gray-100">${shown.map(feedItemHtml).join('')}</ul>` : '<div class="py-4 text-center text-xs text-audit-muted">Nothing here yet. Be the first to post.</div>'}
      ${items.length > shown.length ? `<button type="button" onclick="feedShowCount += 25; refreshFeed()" class="w-full py-2 rounded-xl bg-gray-50 hover:bg-gray-100 text-xs font-bold text-audit-ink">Show more</button>` : ''}
    </div>`;
}
const FEED_LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|org|net|io|co|me|ly|xyz)\b)/i;
async function submitFeedPost(e) {
  e?.preventDefault?.();
  if (feedBusy || !isSignedIn()) return;
  const t = byId('feed-text'); const body = String(t?.value || '').trim();
  if (!body) return;
  if (body.length > FEED_MAX) { showBanner(`Posts can be up to ${FEED_MAX} characters.`, 'warn', 4000); return; }
  if (FEED_LINK_RE.test(body)) { showBanner('Links are not allowed in posts.', 'warn', 4000); return; }
  if (findProfanity(body)) { showBanner('Please remove offensive language before posting.', 'warn', 5000); return; }
  const place = feedPlaceOptions().find(o => o.value === (byId('feed-place')?.value || ''));
  feedBusy = true; const btn = byId('feed-post-btn'); if (btn) btn.disabled = true;
  try {
    const { error } = await supabaseClient.from('feed_posts').insert({ body, place_kind: place ? place.kind : null, place_id: place ? place.id : null, place_name: place ? place.name.slice(0, 120) : null });
    if (error) throw error;
    feedPlace = '';
    showToast('Posted.', 'success');
    await loadFeed();
  } catch (err) {
    showBanner(String(err?.message || 'Could not post. Please try again.'), 'warn', 6000);
  } finally { feedBusy = false; const b = byId('feed-post-btn'); if (b) b.disabled = false; }
}
async function toggleFeedReaction(id) {
  const me = currentUserId();
  if (!me) { accountAuthTab = 'signin'; switchView('account'); return; }
  const set = feedReactions.get(id) || new Set();
  const had = set.has(me);
  if (had) set.delete(me); else set.add(me);
  feedReactions.set(id, set); refreshFeed();
  try {
    const q = had ? supabaseClient.from('feed_reactions').delete().eq('post_id', id).eq('user_id', me) : supabaseClient.from('feed_reactions').insert({ post_id: id });
    const { error } = await q; if (error) throw error;
  } catch (_) { if (had) set.add(me); else set.delete(me); refreshFeed(); }
}
async function deleteFeedPost(id) {
  if (!confirm(window.sowI18n ? sowI18n.t('Delete this post? This cannot be undone.') : 'Delete this post? This cannot be undone.')) return;
  const { error } = await supabaseClient.from('feed_posts').delete().eq('id', id);
  if (error) { showBanner('Could not delete the post.', 'warn', 4000); return; }
  feedPosts = feedPosts.filter(p => p.id !== id); refreshFeed();
}
async function reportFeedPost(id) {
  const reason = prompt(window.sowI18n ? sowI18n.t('Why are you reporting this post? (optional)') : 'Why are you reporting this post? (optional)', '');
  if (reason === null) return;
  const { error } = await supabaseClient.from('feed_reports').insert({ post_id: id, reason: String(reason).slice(0, 300) || null });
  if (error && !/duplicate|unique/i.test(error.message)) { showBanner('Could not send the report.', 'warn', 4000); return; }
  showToast('Thanks. The team will take a look.', 'success');
}
async function setFeedHidden(id, hidden) {
  const { error } = await supabaseClient.from('feed_posts').update({ hidden }).eq('id', id);
  if (error) { showBanner('Could not change the post.', 'warn', 4000); return; }
  const p = feedPosts.find(x => x.id === id); if (p) p.hidden = hidden;
  refreshFeed();
  if (currentView === 'admin') loadFeedAdmin();
}

// ---- Admin tools: the Feed tab ----
async function loadFeedAdmin() {
  if (!canModerate() || !isSupabaseReady()) return;
  feedAdmin.state = 'loading'; refreshAdminPanel();
  try {
    const [rep, hid, mut] = await Promise.all([
      supabaseClient.from('feed_reports').select('id,post_id,reason,created_at,status').eq('status', 'open').order('created_at', { ascending: false }),
      supabaseClient.from('feed_posts').select('id,user_id,username,body,place_name,created_at,hidden').order('created_at', { ascending: false }).limit(300),
      isAdminUser() ? supabaseClient.from('feed_mutes').select('user_id,created_at') : Promise.resolve({ data: [] })
    ]);
    if (rep.error) throw rep.error; if (hid.error) throw hid.error;
    feedAdmin.posts = hid.data || [];
    feedAdmin.reports = rep.data || [];
    feedAdmin.mutes = mut.data || [];
    feedAdmin.state = 'ok';
  } catch (err) {
    feedAdmin.state = /feed_|does not exist|schema cache|relation/i.test(String(err?.message || '')) ? 'missing' : 'error';
    feedAdmin.error = String(err?.message || err);
  }
  refreshAdminPanel();
}
function feedAdminHtml() {
  if (feedAdmin.state === 'idle') { setTimeout(loadFeedAdmin, 0); return '<div class="py-4 text-xs text-audit-muted">Loading…</div>'; }
  if (feedAdmin.state === 'loading') return '<div class="py-4 flex items-center gap-2 text-xs text-audit-muted"><span class="sw-spinner"></span>Loading…</div>';
  if (feedAdmin.state === 'missing') return '<div class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">The feed tables are not set up yet. Run <strong>supabase-feed.sql</strong> in the Supabase SQL editor.</div>';
  if (feedAdmin.state === 'error') return `<div class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950">Could not load the feed: ${escapeHtml(feedAdmin.error || '')} <button type="button" onclick="loadFeedAdmin()" class="font-bold underline">Try again</button></div>`;
  const posts = new Map((feedAdmin.posts || []).map(p => [p.id, p]));
  const byPost = new Map();
  feedAdmin.reports.forEach(r => { if (!byPost.has(r.post_id)) byPost.set(r.post_id, []); byPost.get(r.post_id).push(r); });
  const muted = new Set(feedAdmin.mutes.map(m => String(m.user_id)));
  const postLine = p => `<div class="text-xs"><strong>@${escapeHtml(p.username || '?')}</strong>${muted.has(String(p.user_id)) ? ' <span class="px-1 rounded bg-gray-200 text-[10px] font-bold">muted</span>' : ''} · ${escapeHtml(feedAgo(p.created_at))}${p.place_name ? ' · ' + escapeHtml(p.place_name) : ''}</div><div class="text-sm text-audit-ink whitespace-pre-wrap break-words">${escapeHtml(p.body)}</div>`;
  const btn = (label, on, cls = 'bg-gray-100 text-audit-ink hover:bg-gray-200') => `<button type="button" onclick="${on}" class="px-2.5 py-1 rounded-lg text-[11px] font-bold ${cls}">${label}</button>`;
  const muteBtn = p => isAdminUser() ? (muted.has(String(p.user_id)) ? btn('Unmute', `setFeedMute('${escapeAttr(String(p.user_id))}', false)`) : btn('Mute author', `setFeedMute('${escapeAttr(String(p.user_id))}', true)`)) : '';
  const reported = Array.from(byPost.entries()).map(([pid, reps]) => ({ p: posts.get(pid), reps })).filter(x => x.p);
  const hidden = (feedAdmin.posts || []).filter(p => p.hidden);
  return `<div class="space-y-5">
      <div class="space-y-2"><div class="flex items-center justify-between"><div class="text-xs font-extrabold text-audit-ink">Reported posts${reported.length ? ` <span class="ml-1 px-1.5 rounded-md bg-rose-600 text-white text-[10px]">${reported.length}</span>` : ''}</div>${btn('Refresh', 'loadFeedAdmin()')}</div>
        ${reported.length ? reported.map(({ p, reps }) => `<div class="rounded-xl border border-audit-line px-3.5 py-2.5 space-y-1.5">${postLine(p)}
            <div class="text-[11px] text-rose-900">${reps.length} report${reps.length === 1 ? '' : 's'}${reps.filter(r => r.reason).length ? ': ' + reps.filter(r => r.reason).map(r => escapeHtml(r.reason)).join(' · ') : ''}</div>
            <div class="flex flex-wrap gap-1.5">${p.hidden ? '' : btn('Hide post', `setFeedHidden(${p.id}, true)`, 'bg-rose-600 text-white hover:bg-rose-700')}${btn('Dismiss reports', `closeFeedReports(${p.id})`)}${muteBtn(p)}</div></div>`).join('') : '<div class="text-xs text-audit-muted">No open reports.</div>'}
      </div>
      <div class="space-y-2"><div class="text-xs font-extrabold text-audit-ink">Hidden posts</div>
        ${hidden.length ? hidden.map(p => `<div class="rounded-xl border border-audit-line px-3.5 py-2.5 space-y-1.5 opacity-80">${postLine(p)}<div class="flex flex-wrap gap-1.5">${btn('Show again', `setFeedHidden(${p.id}, false)`)}${muteBtn(p)}</div></div>`).join('') : '<div class="text-xs text-audit-muted">No hidden posts.</div>'}
      </div>
      ${isAdminUser() ? `<div class="space-y-2"><div class="text-xs font-extrabold text-audit-ink">Muted people</div>
        ${feedAdmin.mutes.length ? feedAdmin.mutes.map(m => { const p = (feedAdmin.posts || []).find(x => String(x.user_id) === String(m.user_id)); return `<div class="flex items-center justify-between gap-2 rounded-xl border border-audit-line px-3.5 py-2"><span class="text-xs font-bold">@${escapeHtml(p?.username || String(m.user_id).slice(0, 8))}</span>${btn('Unmute', `setFeedMute('${escapeAttr(String(m.user_id))}', false)`)}</div>`; }).join('') : '<div class="text-xs text-audit-muted">No one is muted.</div>'}
      </div>` : ''}
    </div>`;
}
async function closeFeedReports(postId) {
  const { error } = await supabaseClient.from('feed_reports').update({ status: 'closed' }).eq('post_id', postId).eq('status', 'open');
  if (error) { showBanner('Could not dismiss the reports.', 'warn', 4000); return; }
  loadFeedAdmin();
}
async function setFeedMute(uid, mute) {
  if (mute && !confirm('Mute this person? They will not be able to post until you unmute them.')) return;
  const q = mute ? supabaseClient.from('feed_mutes').insert({ user_id: uid, muted_by: currentUserId() }) : supabaseClient.from('feed_mutes').delete().eq('user_id', uid);
  const { error } = await q;
  if (error && !/duplicate|unique/i.test(error.message)) { showBanner('Could not change the mute.', 'warn', 4000); return; }
  loadFeedAdmin();
}

// A shared link to the leaderboard: ?view=leaderboard
(() => { try { if (new URLSearchParams(location.search).get('view') === 'leaderboard') { window.addEventListener('load', () => setTimeout(() => { switchView('leaderboard'); try { history.replaceState(null, '', location.pathname + location.hash); } catch (_) {} }, 600)); } } catch (_) {} })();


// ---- Waiting for the team: a red dot on the account button, and a total in the account panel ----
function staffPendingCount() {
  if (!canModerate()) return 0;
  let n = adminFlagsState === 'ok' ? adminFlags.length : 0;
  if (isAdminUser() && nbSugState === 'ok') n += nbSuggestions.length;
  if (feedAdmin.state === 'ok') n += new Set(feedAdmin.reports.map(r => r.post_id)).size;
  return n;
}
function refreshStaffBadges() {
  const n = staffPendingCount();
  const label = n ? `${n} waiting for the team` : '';
  [['header-account-btn', 'header-staff-dot', 'absolute -top-0.5 -right-0.5'], ['bn-account', 'bn-staff-dot', 'absolute top-1 right-1/4']].forEach(([btnId, dotId, pos]) => {
    const btn = byId(btnId); if (!btn) return;
    let dot = byId(dotId);
    if (!n) { if (dot) dot.remove(); return; }
    if (!dot) {
      dot = document.createElement('span');
      dot.id = dotId;
      dot.className = `${pos} w-3 h-3 rounded-full bg-rose-600 ring-2 ring-white pointer-events-none`;
      if (getComputedStyle(btn).position === 'static') btn.style.position = 'relative';
      btn.appendChild(dot);
    }
    dot.title = label;
    dot.setAttribute('aria-label', label);
  });
  if (!byId('account-drawer-wrap')?.classList.contains('hidden')) renderAccountDrawer();
}
// Load what staff need to see waiting work, once they are signed in
function loadStaffQueues() {
  if (!canModerate()) { refreshStaffBadges(); return; }
  if (adminFlagsState === 'idle') loadAdminFlags();
  if (isAdminUser() && nbSugState === 'idle') loadNbSuggestions();
  if (feedAdmin.state === 'idle') loadFeedAdmin();
  refreshStaffBadges();
}
// Update the dot whenever one of the queues reloads (after closing a flag, approving a name, hiding a post…)
(() => {
  const wrap = name => {
    const orig = window[name];
    if (typeof orig !== 'function') return;
    window[name] = async function (...args) { try { return await orig.apply(this, args); } finally { refreshStaffBadges(); } };
  };
  ['loadAdminFlags', 'loadNbSuggestions', 'loadFeedAdmin'].forEach(wrap);
})();


// Tab counters in Admin tools (not part of the red dot): ratings the problem finder caught, and undecided overlaps
function manageProblemCount() {
  if (isInitialDataLoading) return 0;
  try { return manageRows().filter(r => (r.problems && r.problems.length) || r.flags).length; } catch (_) { return 0; }
}
function overlapPairCount() {
  if (isInitialDataLoading || !isAdminUser()) return 0;
  try { return findOverlappingRoadPairs().length; } catch (_) { return 0; }
}
