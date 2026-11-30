import type { CSSProperties } from "react";

const orbit = [0, 1, 2, 7, null, 3, 6, 5, 4];

export function LatticeLoader({ label }: { label: string }) {
  return <span role="status" className="lattice-loader text-sm text-muted-foreground">
    <span className="lattice-loader-grid" aria-hidden="true">{orbit.map((delay, index) =>
      <span key={index} data-lattice-cell={delay === null ? undefined : ""} className={delay === null ? "lattice-loader-hole" : "lattice-loader-cell"}
        style={{ "--lattice-delay": `${(delay ?? 0) * 110}ms` } as CSSProperties} />)}</span>
    <span>{label}</span>
  </span>;
}
