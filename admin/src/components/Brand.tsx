import { t } from "../i18n/es";

/** The ReelStore symbol with its name. Below 40 px the symbol drops its film perforations (they would be specks). */
export function Brand({ size = 28, name = true }: { size?: number; name?: boolean }) {
  const file = size < 40 ? "logo-symbol-small.svg" : "logo-symbol.svg";
  return (
    <span className="inline-flex items-center gap-2">
      <img src={`${import.meta.env.BASE_URL}${file}`} alt={name ? "" : t.brand} width={size} height={size} className="shrink-0" />
      {name ? <span className="bg-clip-text text-transparent" style={{ backgroundImage: "var(--rs-brand-gradient)" }}>{t.brand}</span> : null}
    </span>
  );
}
