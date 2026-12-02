# ADR 0267 — Bağlı form bloğunu ayırma

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Bir şablon bloğunun birden çok kökü veya repeat alt düğümü olabilir. Düzenleyici formdaki örneği bağımsız kullanmak isteyebilir.

## Karar

Denetçi bağlı durumu ve sürümü gösterir. Onaydan sonra aynı blok ve örnek kimliğine sahip bağlı node’larda `blockRef.detached` tek taslak işlemiyle işaretlenir. Eski örnek kimliksiz kayıtta yalnız seçili node ayrılır. Kayıtlı alt ağaç ve kaynak sürümü tutulur.

## Sonuçlar

Ayrılmış örnek güncelleme kapsamından çıkar. Başka örnek, blok kitaplığı ve yayımlanmış sürüm aynı kalır. Geri alma bağlantıları geri getirir.
