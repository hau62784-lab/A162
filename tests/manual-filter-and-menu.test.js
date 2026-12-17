#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'Sources', 'TestViewController.m'), 'utf8');
const menu = fs.readFileSync(path.join(root, 'Sources', 'APFMenu.m'), 'utf8');
const bridgeH = fs.readFileSync(path.join(root, 'Sources', 'FridaController.h'), 'utf8');
const bridgeM = fs.readFileSync(path.join(root, 'Sources', 'FridaController.m'), 'utf8');
const agent = fs.readFileSync(path.join(root, 'frida-agent.js'), 'utf8');
assert.doesNotMatch(ui, /Mô phỏng Cluster|simulateCluster|cluster_simulation_result/);
assert.doesNotMatch(bridgeH + bridgeM + agent, /simulate_cluster|simulateCluster|cluster_simulation_result/);
assert.match(ui, /\[stack addArrangedSubview:self\.clusterRecommendationStack\];[\s\S]*\[stack addArrangedSubview:self\.orderCardsStack\];/,
  'Cluster proposals are placed above the all-orders cards');
assert.match(ui, /BOOL showClusterSuggestions=clusterMode;[\s\S]*self\.clusterRecommendationStack\.hidden=!showClusterSuggestions;/,
  'Cluster recommendations remain visible in both manual and automatic Cluster modes');
assert.match(ui, /🟢 Đang bật tự động · đề xuất trực tiếp/);
assert.match(ui, /if \(autoCluster\)[\s\S]*Đề xuất theo dõi · tự động hoặc PICK nhanh khi khả dụng/);
assert.doesNotMatch(ui, /Chọn tổ hợp này|PICK đã chọn/);
assert.doesNotMatch(ui, /Log console card|\[self\.mainStack addArrangedSubview:logCard\]/,
  'the dashboard no longer embeds the log console; logs stay in their dedicated tab');
assert.match(ui, /BOOL eligible=modeCompatible&&!unavailable&&!duplicate&&!isReserved&&ids\.count>0/,
  'manual Single/Server PICK bypasses filterPassed but still respects active reservations');
assert.match(agent, /if\(mode==='cluster'\)runSmartClusterAnalysis\(orders,false\);\s*if\(!CONFIG\.enabled\|\|STATE\.stopped\)return;/,
  'Cluster suggestions are generated live from refreshes before the auto dispatch guard');
assert.match(agent, /SMART_CLUSTER_CACHE\.displayRecommendations=displayOut/,
  'manual display candidates are cached separately from auto candidates');
assert.match(agent, /SMART_CLUSTER_CACHE\.displayRecommendations\|\|SMART_CLUSTER_CACHE\.recommendations/,
  'manual Cluster dispatch can select geometry-valid filter-failing suggestions');
assert.doesNotMatch(agent, /checkOrder\(selectedParent,'common'\)/,
  'manual dispatch overrides filter thresholds after hard safety checks');
assert.match(menu, /Bộ lọc theo chế độ/);
assert.match(menu, /filterProfileMenu:key title:title/);
assert.match(menu, /Bộ lọc theo chế độ/);
assert.match(menu, /setFilterProfile:\[profile copy\] forMode:mode/);
assert.match(menu, /Quay lại danh sách bộ lọc[\s\S]*\[self filterMenu\]/,
  'Back from a mode-specific filter editor returns to the filter-list parent');
console.log('PASS manual-filter-and-menu: no simulation UI, inline Cluster recommendations, manual filter override, mode-specific filter profiles, filter Back navigation');
