import React from 'react';
import { healthMeterFill, healthToneLabel, type HealthBarModel, type HealthTone } from '../lib/health-bar';
import { HelpTip } from './ui';

export function HealthBar({
  model, zh, kind = 'ratio', caption, testid,
}: {
  model: HealthBarModel;
  zh: boolean;
  kind?: 'ratio' | 'coverage' | 'term';
  caption?: string;
  testid?: string;
}) {
  const tone: HealthTone = model.tone;
  return (
    <div className={`health-bar health-${tone}`} data-testid={testid ?? 'health-bar'}>
      <div className="health-bar-head">
        <span className={`risk-badge risk-${tone}`}>{healthToneLabel(tone, zh, kind)}</span>
        {caption ? <span className="small muted">{caption}</span> : null}
      </div>
      <div className="health-track" role="img" aria-label={healthToneLabel(tone, zh, kind)}>
        <span className="health-seg danger" style={{ width: `${model.dangerWidth}%` }} />
        <span className="health-seg warn" style={{ width: `${model.warnWidth}%` }} />
        <span className="health-seg safe" style={{ width: `${model.safeWidth}%` }} />
        <span
          className="health-liq"
          data-testid="health-liq-tick"
          style={{ left: `${model.liquidationPct}%` }}
          title={zh ? '清算线' : 'Liquidation line'}
        />
        {tone !== 'unknown' ? (
          <span
            className="health-pointer"
            data-testid="health-pointer"
            style={{ left: `${model.valuePct}%` }}
          />
        ) : null}
      </div>
      <div className="health-scale">
        <span>{zh ? '危险' : 'Danger'}</span>
        <span className="health-liq-label page-title-row" style={{ left: `${model.liquidationPct}%` }}>{zh ? '清算线' : 'Liquidation'}<HelpTip text={zh ? '清算线对应当前维持质押率。抵押率落到这条线或更低时，仓位可能被强平。' : 'The liquidation line matches the maintenance collateral ratio. At or below this line the position may be margin-called.'} /></span>
        <span>{zh ? '安全' : 'Safe'}</span>
      </div>
    </div>
  );
}

export function HealthMeter({
  model, zh, caption, testid,
}: {
  model: HealthBarModel;
  zh: boolean;
  caption?: string;
  testid?: string;
}) {
  const tone: HealthTone = model.tone;
  const fill = healthMeterFill(model);
  return (
    <div className={`health-meter health-${tone}`} data-testid={testid ?? 'health-meter'}>
      <div className="health-meter-head">
        <span className={`risk-badge risk-${tone}`}>{healthToneLabel(tone, zh, 'ratio')}</span>
        {caption ? <span className="small muted">{caption}</span> : null}
      </div>
      <div className="health-meter-track" role="img" aria-label={healthToneLabel(tone, zh, 'ratio')}>
        <span className="health-meter-fill" data-testid="health-meter-fill" style={{ width: `${fill}%` }} />
        <span
          className="health-meter-liq"
          data-testid="health-liq-tick"
          style={{ left: `${model.liquidationPct}%` }}
          title={zh ? '维持抵押率' : 'Maintenance ratio'}
        />
      </div>
    </div>
  );
}
