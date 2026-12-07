import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

// #617 round 2 (617-A1 extension, 0.5.99): every countdown and one-time airspace gate below reads
// the session's server-time floor (`useSessionServerClock` or `sessionServerNow`) and never the
// bare device clock. The behaviour is proven at representative seams in each feature's own tests;
// this audit keeps a later edit from quietly putting one of these sites back on the device clock.
const FLOORED_SITES = [
  // Airspace timers, fleet alert cooldown and shuttle transit (round 1).
  'src/components/TurnPhaseTimer.tsx',
  'src/components/FleetAlertControl.tsx',
  'src/components/ShuttleControl.tsx',
  // One-time airspace gates (round 2, follow-up 1).
  'src/components/AirspaceStatusView.tsx',
  'src/components/AirspaceControl.tsx',
  'src/components/HighwallMining.tsx',
  'src/components/BaseCapybaraCargoTransferPanel.tsx',
  'src/components/EndeavourResearchPanel.tsx',
  'src/components/EndeavourFieldUpgradePanel.tsx',
  'src/components/MaliadesPanel.tsx',
  'src/components/WarriorRepairDronesPanel.tsx',
  'src/components/GorgoneionRepairDronesPanel.tsx',
  'src/components/PhiliaRepairPanel.tsx',
  'src/components/ChacauRepairPanel.tsx',
  'src/components/MacawRepairPanel.tsx',
  'src/components/AllyRepairPanel.tsx',
  'src/components/BoaRecyclingPanel.tsx',
  'src/lib/consoleRepairAbility.ts',
  'src/lib/allyRepairService.ts',
  'src/lib/macawRepairService.ts',
  'src/lib/chacauRepairService.ts',
  'src/lib/endeavourFieldUpgradeService.ts',
  'src/lib/maliadesService.ts',
  // Other visible clocks (round 2, follow-up 3).
  'src/components/JumpDriveConsole.tsx',
  'src/components/Voyage33MovementWorkspace.tsx',
  'src/components/WolfCommanderAmnestyPanels.tsx',
  // The facilitator console clock and the emergency interlock (round 3, follow-up 2).
  'src/routes/GmConsole.tsx',
  'src/lib/gmClock.ts',
  'src/components/EmergencyTimerPauseControl.tsx',
  // The closed-window gates on player jumps and Team actions (round 4, #679 S1 and R3-S1).
  'src/lib/phaseWindow.ts',
  'src/components/NebulaJumpPanel.tsx',
  'src/components/SmallShipJumpWorkspace.tsx',
  'src/components/SmallShipJumpPanel.tsx',
  'src/components/MaintenanceSystems.tsx',
  'src/components/DioneVipCards.tsx',
  'src/components/AegisConsoleWorkspace.tsx',
  // The closed-window gates on cargo, recharge, scouting, the Hummingbird roll and Vulcan labour (#679 round 4).
  'src/components/ScoutRequestControls.tsx',
  'src/components/HummingbirdHarvest.tsx',
  'src/components/VulcanAdditionalLabourPanel.tsx',
  // The Macaw dismantling apply gate (#679 rounds 9 and 12, R89-N4).
  'src/components/PermissionedDismantlingPanel.tsx',
] as const;

it('keeps every audited countdown and airspace gate off the bare device clock', () => {
  const deviceClockReads = FLOORED_SITES.flatMap((path) =>
    readFileSync(resolve(process.cwd(), path), 'utf8').split('\n').flatMap((line, index) =>
      /\bDate\.now\b/.test(line) ? [`${path}:${index + 1}: ${line.trim()}`] : []));
  expect(deviceClockReads).toEqual([]);
});
