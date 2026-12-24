import React from 'react';

export function PageSkeleton({
  label, rows = 5, testid = 'page-skeleton',
}: {
  label: string;
  rows?: number;
  testid?: string;
}) {
  return (
    <div className="stack" data-testid={testid} aria-busy="true" aria-label={label}>
      <section className="card">
        <div className="skel skel-title" />
        <div className="skel skel-line" />
        <div className="asset-list">
          {Array.from({ length: rows }, (_, i) => <div key={i} className="skel skel-row" />)}
        </div>
      </section>
    </div>
  );
}

export function MetricValue({ value, className }: { value: string; className?: string }) {
  const blank = !value || value === '—' || value === '-' || value === '--';
  return <span className={`${blank ? 'metric-empty' : 'metric-num'} ${className ?? ''}`.trim()}>{blank ? '—' : value}</span>;
}
