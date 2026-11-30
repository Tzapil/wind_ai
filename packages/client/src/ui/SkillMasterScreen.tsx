import { AbilityDefSchema, BalanceSchema, SkillDefSchema, statValue, xpToLevel } from '@poputnogo-vetra/core';
import balanceJson from '../../../../data/balance.json';
import skillsJson from '../../../../data/skills.json';
import abilitiesJson from '../../../../data/abilities.json';
import { formatSilver } from '../i18n/format';
import { t, type TranslationKey } from '../i18n/t';
import type { ClientStore } from '../store/ClientStore';

const balance = BalanceSchema.parse(balanceJson);
const skills = skillsJson.map((value) => SkillDefSchema.parse(value));
const abilities = abilitiesJson.map((value) => AbilityDefSchema.parse(value));

export function SkillMasterScreen({ store, portId }: { store: ClientStore; portId: string }) {
  const state = store.snapshot.value?.state;
  if (!state) return null;
  const captain = state.captains[state.playerCaptainId]!;
  const sale = statValue(state, { balance, skills, abilities }, captain.id,
    'trade.sellMul', balance.sellFactor);
  return <section class="skill-master hud-surface" aria-label={t('ui.skills.title')}>
    <h2>{t('ui.skills.title')}</h2>
    <p>{t('ui.skills.points', { count: captain.abilityPoints })}</p>
    <div class="skill-master-grid">
      {skills.filter((skill) => skill.id === 'navigation' || skill.id === 'trading').map((skill) => {
        const progress = captain.skills[skill.id];
        if (!progress) return null;
        const canTeach = skill.teachers.includes(portId);
        const next = Math.min(progress.level + 1, progress.master ? 100 : 30);
        return <section key={skill.id}>
          <h3>{t(`ui.skills.${skill.id}` as TranslationKey)}</h3>
          <p>{t('ui.skills.level', { level: progress.level })} · {t('ui.skills.xp', {
            current: progress.xp, needed: xpToLevel(next),
          })}</p>
          {skill.abilities.map((id) => {
            const ability = abilities.find((item) => item.id === id)!;
            const owned = captain.abilities.includes(id);
            return <div class="skill-ability" key={id}>
              <span>{t(`ui.abilities.${id}` as TranslationKey)} · {t('ui.skills.level', { level: ability.requiredLevel })}</span>
              <button type="button" disabled={owned || !canTeach || progress.level < ability.requiredLevel ||
                captain.abilityPoints < 1 || captain.silver < ability.cost}
                onClick={() => store.dispatch({ type: 'BuyAbility', abilityId: id })}>
                {owned ? t('ui.skills.owned') : t('ui.skills.buy', { cost: formatSilver(ability.cost) })}
              </button>
            </div>;
          })}
          {progress.level >= 30 && <button type="button" disabled={!canTeach ||
            (progress.master && captain.silver < balance.skills.renounceCost)}
            onClick={() => store.dispatch(progress.master
              ? { type: 'RenounceMaster', skillId: skill.id }
              : { type: 'BecomeMaster', skillId: skill.id })}>
            {progress.master ? t('ui.skills.renounce', { cost: formatSilver(balance.skills.renounceCost) })
              : t('ui.skills.master')}
          </button>}
        </section>;
      })}
    </div>
    <section class="skill-price-breakdown">
      <h3>{t('ui.skills.priceBreakdown')}</h3>
      <p>{t('ui.skills.basePrice')}: {(balance.sellFactor * 100).toFixed(1)}%</p>
      {sale.breakdown.length ? sale.breakdown.map((effect) =>
        <p key={`${effect.source.kind}.${effect.source.id}`}>{t('ui.skills.effect', {
          name: t(`ui.${effect.source.kind === 'ability' ? 'abilities' : 'skills'}.${effect.source.id}` as TranslationKey),
          percent: (effect.value * 100).toFixed(1),
        })}</p>) : <p>{t('ui.skills.none')}</p>}
      <strong>{t('ui.skills.resultPrice')}: {(sale.value * 100).toFixed(1)}%</strong>
    </section>
  </section>;
}
