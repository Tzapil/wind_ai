import { BalanceSchema, friendshipBand, gameTimeOf, titleNameKey } from '@poputnogo-vetra/core';
import balanceJson from '../../../../data/balance.json';
import portsJson from '../../../../data/ports.json';
import { formatSilver } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';

const rules = BalanceSchema.parse(balanceJson).progression;

export function TownHallScreen({ store, portId }: { store: ClientStore; portId: string }) {
  const state = store.snapshot.value?.state;
  const port = portsJson.find((item) => item.id === portId);
  if (!state || !port) return null;
  const captain = state.captains[state.playerCaptainId]!;
  const band = friendshipBand(captain, port.nation, rules);
  const nextLevel = captain.titleLevel + 1;
  const fee = rules.titleFeeFactor * nextLevel * nextLevel;
  const canClaim = captain.nationId !== 'neutral' && portId === rules.capitals[captain.nationId]
    && nextLevel <= rules.stageMaxTitle && captain.fame >= rules.titles[nextLevel - 1]!
    && captain.silver >= fee;
  const week = Math.floor(gameTimeOf(state.tick).day / 7);
  const used = captain.donationWeek === week ? captain.donationPoints : 0;
  const donationCost = rules.donationCost *
    ((captain.friendship[port.nation] ?? 0) >= rules.donationHighFriendship ? rules.donationHighMultiplier : 1);
  return <section class="town-hall hud-surface" aria-label={t('ui.townHall.title')}>
    <h2>{t('ui.townHall.title')}</h2>
    <p>{t('ui.townHall.rank', { title: t(titleNameKey(captain) as TranslationKey) })}</p>
    <p>{t('ui.townHall.fame', { value: captain.fame })}</p>
    {captain.nationId === 'neutral' && <div>
      <h3>{t('ui.townHall.chooseNation')}</h3>
      {Object.keys(rules.capitals).map((nationId) =>
        <button key={nationId} type="button" onClick={() => store.dispatch({ type: 'ChooseNation', nationId })}>
          {t(`ui.port.nation.${nationId}` as TranslationKey)}
        </button>)}
    </div>}
    {port.nation === 'neutral' ? <p>{t('ui.townHall.neutralDuty')}</p> : <>
      <p>{t('ui.townHall.friendship', { value: captain.friendship[port.nation] ?? 0 })}</p>
      {band?.duty !== null && band && <p>{t('ui.townHall.duty', { value: Math.round(band.duty * 100) })}</p>}
      <p>{t('ui.townHall.weeklyLimit', { used, limit: rules.donationWeeklyLimit })}</p>
      <button type="button" disabled={used >= rules.donationWeeklyLimit || captain.silver < donationCost ||
        !band || band.service === 'closed' || band.service === 'limited'}
        onClick={() => store.dispatch({ type: 'DonateToTreasury', points: 1 })}>
        {t('ui.townHall.donate', { cost: formatSilver(donationCost) })}
      </button>
    </>}
    {nextLevel <= rules.stageMaxTitle && portId === rules.capitals[captain.nationId] && <div>
      <p>{t('ui.townHall.requiresFame', { value: rules.titles[nextLevel - 1]! })}</p>
      <button type="button" disabled={!canClaim} onClick={() => store.dispatch({ type: 'ClaimTitle' })}>
        {t('ui.townHall.claim', { cost: formatSilver(fee) })}
      </button>
    </div>}
  </section>;
}
