/**
 * Pure-native Rust Factory Terminal IPC bridge.
 * Calls Tauri `factory_*` commands when hosted inside the native runtime binary,
 * and cleanly reports `available: false` when previewed in a plain web browser.
 */
import {invoke} from '@tauri-apps/api/core';

export function isNativeFactoryHost() {
  return typeof window !== 'undefined'
    && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
}

async function call(cmd, args = {}) {
  if (!isNativeFactoryHost()) {
    throw new Error('当前为浏览器预览态，未连接纯原生 Rust 终端内核');
  }
  return invoke(cmd, args);
}

export const nativeFactoryBridge = {
  isAvailable: isNativeFactoryHost,
  getStatus: (stationRoot = null) => call('factory_get_status', {stationRoot}),
  setState: state => call('factory_set_state', {state}),
  initializeAdmin: (username, displayName, password) => call('factory_initialize_admin', {username, displayName, password}),
  login: (username, password) => call('factory_login', {username, password}),
  logout: () => call('factory_logout'),
  people: () => call('factory_people'),
  registerRecipeFile: (nativeLidPkg = false) => call('factory_register_recipe_file', {nativeLidPkg}),
  managePerson: person => call('factory_manage_person', person),
  submitChange: change => call('factory_submit_change', change),
  reviewChange: (id, decision, reason) => call('factory_review_change', {id, decision, reason}),
  setUserPin: (username, newPassword) => call('factory_set_user_pin', {username, newPassword}),
  setLot: lotId => call('factory_set_lot', {lotId}),
  setSaveMode: mode => call('factory_set_save_mode', {mode}),
  updateStoragePolicy: policy => call('factory_update_storage_policy', {policy}),
  executeCleanup: () => call('factory_execute_cleanup'),
  ackAlarm: code => call('factory_ack_alarm', {code}),
  resetAlarms: () => call('factory_reset_alarms'),
  manualIoJog: bits => call('factory_manual_io_jog', {bits}),
  commitOverrides: (recipeId, overrides) => call('factory_commit_overrides', {recipeId, overrides}),
  toggleWebVisu: enable => call('factory_toggle_webvisu', {enable}),
  inspectLidPkgNative: ({imagePath, imageName = null, paramOverrides = null, productionTrigger = false, recipeId = null}) =>
    call('factory_inspect_lid_pkg_native', {imagePath, imageName, paramOverrides, productionTrigger, recipeId}),
  pickAndInspectLidPkg: ({paramOverrides = null, productionTrigger = false, recipeId = null} = {}) =>
    call('factory_pick_and_inspect_lid_pkg', {paramOverrides, productionTrigger, recipeId}),
};
