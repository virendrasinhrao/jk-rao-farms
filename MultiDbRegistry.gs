/**
 * JK Rao Farms - Multi Database Registry foundation
 *
 * Add this file to the EXISTING Apps Script project as MultiDbRegistry.gs.
 * Do not replace Code.gs. Wire multiDbHandleAction_(payload) into handleRequest()
 * before the legacy single-spreadsheet action switch.
 *
 * Required Script Properties:
 *   FARM_MASTER_OWNER_EMAIL = verified Master Owner Google email
 *   FARM_TEMPLATE_SPREADSHEET_ID = template spreadsheet ID (defaults to the
 *                                  current public HTML template ID)
 *
 * Run multiDbSetupRegistry() ONCE while signed in as the Master Owner.
 * The Apps Script web app must execute as the deploying Master Owner.
 */

const MULTIDB_TEMPLATE_DEFAULT_ = '1gPBqk6HaOodeAZwMeXZkWjWEotffgaa9lRezafW9ixc';
const MULTIDB_REGISTRY_PROP_ = 'FARM_MULTI_DB_REGISTRY_ID';
const MULTIDB_FOLDER_PROP_ = 'FARM_MULTI_DB_FOLDER_ID';
const MULTIDB_SESSION_TTL_ = 21600;
const MULTIDB_SHEETS_ = {
  Users: ['Email', 'Name', 'CreatedAt', 'LastSeenAt', 'Status'],
  Databases: ['DatabaseId', 'DatabaseName', 'OwnerEmail', 'CreatedAt', 'Status', 'TemplateId'],
  Access: ['Email', 'DatabaseId', 'Status', 'Permission', 'Role', 'CreatedAt', 'UpdatedAt', 'MustResetMpin'],
  EditRequests: ['RequestId', 'Email', 'DatabaseId', 'Status', 'RequestedAt', 'ReviewedAt', 'ReviewedBy', 'Note'],
  AuditLog: ['Timestamp', 'ActorEmail', 'Action', 'TargetEmail', 'DatabaseId', 'Details']
};

function multiDbSetupRegistry() {
  const props = PropertiesService.getScriptProperties();
  const master = String(props.getProperty('FARM_MASTER_OWNER_EMAIL') || '').trim().toLowerCase();
  if (!master) throw new Error('Script Property FARM_MASTER_OWNER_EMAIL પહેલાં સેટ કરો.');
  const signedIn = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (signedIn && signedIn !== master) throw new Error('આ Registry માત્ર Master Owner બનાવી શકે.');
  let id = props.getProperty(MULTIDB_REGISTRY_PROP_);
  let ss = null;
  if (id) {
    try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('JK Rao Farms - Central Registry');
    id = ss.getId();
    props.setProperty(MULTIDB_REGISTRY_PROP_, id);
  }
  Object.keys(MULTIDB_SHEETS_).forEach(function(name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const headers = MULTIDB_SHEETS_[name];
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  });
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > Object.keys(MULTIDB_SHEETS_).length &&
      defaultSheet.getLastRow() === 0) ss.deleteSheet(defaultSheet);

  let folderId = props.getProperty(MULTIDB_FOLDER_PROP_);
  if (!folderId) {
    const folder = DriveApp.createFolder('JK Rao Farms - Farmer Databases');
    folderId = folder.getId();
    props.setProperty(MULTIDB_FOLDER_PROP_, folderId);
  }
  multiDbAudit_(master, 'REGISTRY_SETUP', master, '', 'Registry initialized');
  return { status: 'success', registryId: id, folderId: folderId };
}

/**
 * Call this from handleRequest(payload) for the actions listed below.
 * Returns null for unrelated actions, allowing the existing handler to continue.
 */
function multiDbHandleAction_(payload) {
  const p = payload || {};
  const action = String(p.action || '');
  const actions = [
    'multiDbList', 'multiDbCreate', 'multiDbRequestEdit',
    'multiDbOwnerList', 'multiDbSetAccess', 'multiDbReviewEdit'
  ];
  if (actions.indexOf(action) < 0) return null;

  const identity = multiDbVerifyGoogleAccess_(p.googleAccessToken);
  if (action === 'multiDbList') return multiDbList_(identity);
  if (action === 'multiDbCreate') return multiDbCreate_(identity, p);
  if (action === 'multiDbRequestEdit') return multiDbRequestEdit_(identity, p);
  if (action === 'multiDbOwnerList') {
    multiDbRequireMaster_(identity.email);
    return multiDbOwnerList_();
  }
  if (action === 'multiDbSetAccess') {
    multiDbRequireMaster_(identity.email);
    return multiDbSetAccess_(identity, p);
  }
  if (action === 'multiDbReviewEdit') {
    multiDbRequireMaster_(identity.email);
    return multiDbReviewEdit_(identity, p);
  }
  return null;
}

function multiDbVerifyGoogleAccess_(accessToken) {
  const token = String(accessToken || '').trim();
  if (!token || token.length < 20) throw new Error('Google Login ફરીથી કરો.');
  const response = UrlFetchApp.fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    method: 'get',
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) throw new Error('Google Login Token માન્ય નથી અથવા Expire થયું છે.');
  const profile = JSON.parse(response.getContentText() || '{}');
  const email = String(profile.email || '').trim().toLowerCase();
  if (!email || profile.email_verified !== true) throw new Error('Google Verified Email મળ્યું નથી.');
  return { email: email, name: String(profile.name || email) };
}

function multiDbCreate_(identity, payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const registry = multiDbRegistry_();
    const existing = multiDbRows_('Databases').filter(function(r) {
      return String(r.OwnerEmail).toLowerCase() === identity.email && r.Status === 'ACTIVE';
    });
    const requestedName = String(payload.databaseName || '').trim();
    const name = requestedName || ('Kheti Hisab - ' + identity.name);
    if (name.length > 90) throw new Error('Database નામ 90 અક્ષરથી ઓછું રાખો.');
    const templateId = String(PropertiesService.getScriptProperties().getProperty('FARM_TEMPLATE_SPREADSHEET_ID') || MULTIDB_TEMPLATE_DEFAULT_).trim();
    const folderId = PropertiesService.getScriptProperties().getProperty(MULTIDB_FOLDER_PROP_);
    if (!folderId) throw new Error('Registry setup પહેલાં ચલાવો.');
    const folder = DriveApp.getFolderById(folderId);
    const copy = DriveApp.getFileById(templateId).makeCopy(name, folder);
    const now = new Date();
    multiDbAppend_('Databases', [copy.getId(), name, identity.email, now, 'ACTIVE', templateId]);
    multiDbAppend_('Access', [identity.email, copy.getId(), 'ACTIVE', 'EDIT', 'FARM_OWNER', now, now, false]);
    multiDbUpsertUser_(identity);
    multiDbAudit_(identity.email, 'DATABASE_CREATED', identity.email, copy.getId(), 'New template copy created by server');
    return {
      status: 'success',
      database: { id: copy.getId(), name: name, permission: 'EDIT', role: 'FARM_OWNER', status: 'ACTIVE' },
      existingDatabaseCount: existing.length
    };
  } finally {
    lock.releaseLock();
  }
}

function multiDbList_(identity) {
  multiDbUpsertUser_(identity);
  const dbs = multiDbRows_('Databases');
  const access = multiDbRows_('Access').filter(function(r) {
    return String(r.Email).toLowerCase() === identity.email && r.Status === 'ACTIVE';
  });
  const byId = {};
  dbs.forEach(function(d) { byId[String(d.DatabaseId)] = d; });
  const list = access.map(function(a) {
    const d = byId[String(a.DatabaseId)];
    if (!d || d.Status !== 'ACTIVE') return null;
    return {
      id: String(d.DatabaseId), name: String(d.DatabaseName),
      status: a.Status, permission: a.Permission, role: a.Role,
      mustResetMpin: String(a.MustResetMpin) === 'true'
    };
  }).filter(Boolean);
  return { status: 'success', databases: list };
}

function multiDbRequestEdit_(identity, payload) {
  const dbId = String(payload.databaseId || '').trim();
  const access = multiDbFindAccess_(identity.email, dbId);
  if (!access || access.Status !== 'ACTIVE') throw new Error('આ Database માટે સક્રિય Access નથી.');
  if (access.Permission === 'EDIT') return { status: 'success', message: 'તમારી પાસે પહેલેથી Edit Permission છે.' };
  const pending = multiDbRows_('EditRequests').some(function(r) {
    return String(r.Email).toLowerCase() === identity.email &&
      String(r.DatabaseId) === dbId && r.Status === 'PENDING';
  });
  if (pending) return { status: 'success', message: 'Edit Request પહેલેથી Pending છે.' };
  const now = new Date();
  const requestId = Utilities.getUuid();
  multiDbAppend_('EditRequests', [requestId, identity.email, dbId, 'PENDING', now, '', '', '']);
  multiDbAudit_(identity.email, 'EDIT_REQUESTED', identity.email, dbId, requestId);
  return { status: 'success', requestId: requestId };
}

function multiDbOwnerList_() {
  return {
    status: 'success',
    users: multiDbRows_('Users'),
    databases: multiDbRows_('Databases'),
    access: multiDbRows_('Access'),
    editRequests: multiDbRows_('EditRequests')
  };
}

function multiDbSetAccess_(identity, payload) {
  const email = String(payload.email || '').trim().toLowerCase();
  const dbId = String(payload.databaseId || '').trim();
  const status = String(payload.status || '').toUpperCase();
  if (!email || !dbId || ['ACTIVE', 'DISABLED'].indexOf(status) < 0) throw new Error('Email, Database અને ACTIVE/DISABLED જરૂરી છે.');
  const sh = multiDbSheet_('Access');
  const values = sh.getDataRange().getValues();
  let row = -1;
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).toLowerCase() === email && String(values[i][1]) === dbId) { row = i + 1; break; }
  }
  if (row < 0) throw new Error('Access record મળ્યો નથી.');
  const now = new Date();
  sh.getRange(row, 3).setValue(status);
  sh.getRange(row, 7).setValue(now);
  if (status === 'DISABLED') sh.getRange(row, 4).setValue('READ_ONLY');
  if (status === 'ACTIVE') sh.getRange(row, 8).setValue(true);
  multiDbAudit_(identity.email, 'ACCESS_' + status, email, dbId, 'Status changed by Master Owner');
  return { status: 'success' };
}

function multiDbReviewEdit_(identity, payload) {
  const requestId = String(payload.requestId || '').trim();
  const decision = String(payload.decision || '').toUpperCase();
  if (!requestId || ['APPROVE', 'REJECT'].indexOf(decision) < 0) throw new Error('Request અને APPROVE/REJECT જરૂરી છે.');
  const sh = multiDbSheet_('EditRequests');
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]) !== requestId) continue;
    if (String(values[i][3]) !== 'PENDING') throw new Error('આ Request પહેલેથી Review થઈ ગઈ છે.');
    const email = String(values[i][1]).toLowerCase();
    const dbId = String(values[i][2]);
    const now = new Date();
    sh.getRange(i + 1, 4, 1, 4).setValues([[decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', now, identity.email, '']]);
    if (decision === 'APPROVE') {
      const a = multiDbFindAccess_(email, dbId);
      if (!a || a.Status !== 'ACTIVE') throw new Error('Disabled Access માટે Edit મંજૂર ન થઈ શકે.');
      multiDbUpdateAccess_(email, dbId, { Permission: 'EDIT', UpdatedAt: now });
    }
    multiDbAudit_(identity.email, 'EDIT_' + decision, email, dbId, requestId);
    return { status: 'success' };
  }
  throw new Error('Edit Request મળી નથી.');
}

function multiDbRegistry_() {
  const id = PropertiesService.getScriptProperties().getProperty(MULTIDB_REGISTRY_PROP_);
  if (!id) throw new Error('Central Registry તૈયાર નથી. Master Ownerએ multiDbSetupRegistry() ચલાવવું પડશે.');
  return SpreadsheetApp.openById(id);
}
function multiDbSheet_(name) {
  const sh = multiDbRegistry_().getSheetByName(name);
  if (!sh) throw new Error('Registry sheet મળતી નથી: ' + name);
  return sh;
}
function multiDbRows_(name) {
  const sh = multiDbSheet_(name);
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(String);
  return values.slice(1).filter(function(r) { return r.some(function(v) { return v !== ''; }); }).map(function(r) {
    const o = {};
    headers.forEach(function(h, i) { o[h] = r[i]; });
    return o;
  });
}
function multiDbAppend_(name, row) {
  multiDbSheet_(name).appendRow(row);
}
function multiDbUpsertUser_(identity) {
  const sh = multiDbSheet_('Users');
  const values = sh.getDataRange().getValues();
  const now = new Date();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).toLowerCase() === identity.email) {
      sh.getRange(i + 1, 2, 1, 2).setValues([[identity.name, values[i][2] || now]]);
      sh.getRange(i + 1, 4, 1, 2).setValues([[now, 'ACTIVE']]);
      return;
    }
  }
  multiDbAppend_('Users', [identity.email, identity.name, now, now, 'ACTIVE']);
}
function multiDbFindAccess_(email, dbId) {
  return multiDbRows_('Access').find(function(r) {
    return String(r.Email).toLowerCase() === String(email).toLowerCase() && String(r.DatabaseId) === String(dbId);
  }) || null;
}
function multiDbUpdateAccess_(email, dbId, changes) {
  const sh = multiDbSheet_('Access');
  const values = sh.getDataRange().getValues();
  const headers = values[0].map(String);
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).toLowerCase() !== String(email).toLowerCase() || String(values[i][1]) !== String(dbId)) continue;
    Object.keys(changes).forEach(function(k) {
      const c = headers.indexOf(k);
      if (c >= 0) sh.getRange(i + 1, c + 1).setValue(changes[k]);
    });
    return true;
  }
  return false;
}
function multiDbRequireMaster_(email) {
  const master = String(PropertiesService.getScriptProperties().getProperty('FARM_MASTER_OWNER_EMAIL') || '').trim().toLowerCase();
  if (!master || email !== master) throw new Error('આ કામગીરી માત્ર Master Owner કરી શકે.');
}
function multiDbAudit_(actor, action, target, dbId, details) {
  try { multiDbAppend_('AuditLog', [new Date(), actor, action, target, dbId, details]); } catch (e) {}
}
