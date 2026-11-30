import { useState } from 'preact/hooks';
import { AbilityDefSchema, BalanceSchema, ShipDefSchema, SkillDefSchema, canBuyShipTier, shipXpLevel, statValue } from '@poputnogo-vetra/core';
import type { ShipDef, StatId } from '@poputnogo-vetra/core';
import balanceJson from '../../../../data/balance.json';
import shipsJson from '../../../../data/ships.json';
import portsJson from '../../../../data/ports.json';
import skillsJson from '../../../../data/skills.json';
import abilitiesJson from '../../../../data/abilities.json';
import { formatSilver } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';

const ships = ShipDefSchema.array().parse(shipsJson);
const data = { balance: BalanceSchema.parse(balanceJson), skills: SkillDefSchema.array().parse(skillsJson), abilities: AbilityDefSchema.array().parse(abilitiesJson) };

function shipTypeName(id: string): string {
  return t(`ui.shipyard.type.${id}` as TranslationKey);
}

export function ShipyardScreen({ store, portId }: { store: ClientStore; portId: string }) {
  const state = store.snapshot.value?.state;
  const [selected, setSelected] = useState('pinnace');
  const [newName, setNewName] = useState('');
  const [rename, setRename] = useState('');
  if (!state) return null;
  const captain = state.captains[state.playerCaptainId]!;
  const current = state.ships[captain.shipId!]!;
  const currentDef = ships.find((ship) => ship.id === current.typeId)!;
  const target = ships.find((ship) => ship.id === selected)!;
  const port = state.player.location.kind === 'port' ? portId : '';
  const portNation = portsJson.find((item) => item.id === port)?.nation ?? 'neutral';
  const preview = (def: ShipDef, stat: StatId, base: number) =>
    statValue(state, data, captain.id, stat, base);
  const currentHold = preview(currentDef, 'ship.hold', currentDef.hold);
  const targetHold = preview(target, 'ship.hold', target.hold);
  const currentSpeed = preview(currentDef, 'ship.vmax', currentDef.vmaxKn);
  const targetSpeed = preview(target, 'ship.vmax', target.vmaxKn);
  const tradeIn = Math.floor(currentDef.price * 0.5);
  const price = Math.round(statValue(state, data, captain.id, 'shipyard.priceMul', target.price,
    { nation: portNation }).value);
  const cargoUsed = current.provisions + current.cargo.reduce((sum, lot) => sum + lot.qty, 0);
  const offered = target.tier > 0 && target.shipyards.includes(port);
  const reason = !offered ? 'notSold'
    : !canBuyShipTier(captain, target.tier, data.balance.progression) ? 'titleLow'
    : (captain.skills.navigation?.level ?? 0) < target.navigation ? 'navigationLow'
    : current.crew > target.crewMax ? 'crewLarge'
    : cargoUsed > targetHold.value ? 'sellExcess'
    : captain.silver + tradeIn < price ? 'silverLow' : null;
  const stat = (label: TranslationKey, base: number, value: number, effects: { source: { kind: string; id: string }; value: number }[]) =>
    <li>{t(label)}: {base} → {value.toFixed(1)}
      {effects.length > 0 && <small> ({effects.map((effect) =>
        `${effect.source.kind === 'skill' ? t(`ui.skills.${effect.source.id}` as TranslationKey) : effect.source.id} ${effect.value > 0 ? '+' : ''}${(effect.value * 100).toFixed(1)}%`).join(', ')})</small>}
    </li>;
  return <section class="shipyard hud-surface" aria-label={t('ui.shipyard.title')}>
    <h2>{t('ui.shipyard.title')}</h2>
    <p>{t('ui.shipyard.current', { type: shipTypeName(current.typeId), name: current.name || shipTypeName(current.typeId) })}</p>
    <div class="shipyard-xp">
      {(['maneuverability', 'armament', 'construction'] as const).map((branch) =>
        <span key={branch}>{t('ui.shipyard.xpValue', { branch: t(`ui.shipyard.xp.${branch}`), level: shipXpLevel(current.xp[branch]), xp: current.xp[branch] })}</span>)}
    </div>
    <label for="shipyard-rename">{t('ui.shipyard.renameLabel')}</label>
    <div class="shipyard-row">
      <input id="shipyard-rename" maxLength={60} value={rename} placeholder={current.name || shipTypeName(current.typeId)}
        onInput={(event) => setRename(event.currentTarget.value)} />
      <button type="button" disabled={!rename.trim()} onClick={() => {
        store.dispatch({ type: 'RenameShip', name: rename.trim() }); setRename('');
      }}>{t('ui.shipyard.rename')}</button>
    </div>
    <h3>{t('ui.shipyard.buy')}</h3>
    <div class="shipyard-options">{ships.filter((ship) => ship.tier > 0).map((ship) =>
      <button key={ship.id} type="button" class={selected === ship.id ? 'selected' : ''}
        aria-pressed={selected === ship.id} onClick={() => setSelected(ship.id)}>{shipTypeName(ship.id)}</button>)}</div>
    <p>{t('ui.shipyard.offer', { price: formatSilver(price), tradeIn: formatSilver(tradeIn) })}</p>
    <p>{t('ui.shipyard.requirements', { navigation: target.navigation, title: data.balance.progression.firstShipTierTitle })}</p>
    <table><thead><tr><th>{t('ui.shipyard.stat')}</th><th>{t('ui.shipyard.before')}</th><th>{t('ui.shipyard.after')}</th></tr></thead>
      <tbody>
        <tr><td>{t('ui.shipyard.speed')}</td><td>{currentSpeed.value.toFixed(1)}</td><td>{targetSpeed.value.toFixed(1)}</td></tr>
        <tr><td>{t('ui.shipyard.hold')}</td><td>{currentHold.value.toFixed(1)}</td><td>{targetHold.value.toFixed(1)}</td></tr>
        <tr><td>{t('ui.shipyard.crew')}</td><td>{currentDef.crewMax}</td><td>{target.crewMax}</td></tr>
      </tbody></table>
    <ul class="shipyard-breakdown">
      {stat('ui.shipyard.speed', target.vmaxKn, targetSpeed.value, targetSpeed.breakdown)}
      {stat('ui.shipyard.hold', target.hold, targetHold.value, targetHold.breakdown)}
    </ul>
    <label for="shipyard-name">{t('ui.shipyard.newName')}</label>
    <input id="shipyard-name" maxLength={60} value={newName} onInput={(event) => setNewName(event.currentTarget.value)} />
    {reason && <p role="status">{t(`ui.shipyard.reason.${reason}`)}</p>}
    <button type="button" disabled={!!reason || !newName.trim()} onClick={() => {
      store.dispatch({ type: 'BuyShip', shipTypeId: target.id, name: newName.trim() }); setNewName('');
    }}>{t('ui.shipyard.confirm')}</button>
  </section>;
}
