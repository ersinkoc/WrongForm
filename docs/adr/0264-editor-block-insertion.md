# ADR 0264 — Düzenleyicide blok ekleme ve kaynak kimlikleri

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Seçimden oluşturulan bir blok başka sayfaya veya repeat kapsamına eklenebilir. Bloğun yerel kimliği ile her eklemenin formdaki kimliği ayrı tutulmalıdır.

## Karar

Blok diyaloğu etkin tenant ve eklenti katkılarını katalogdan okur. Seçim kaydedilirken pano kapsam eşlemesi, alt ağaç ve başvurulan form değişkenlerini kapsar. Eski blok bağlantıları bağımsız fragment'a taşınmaz. Yerel alan kimlikleri sürümler için korunur.

Ekleme pano planını kullanır. Hedef kapsamda çakışan anahtarlar ve fragment'a ait WFX referansları birlikte eşlenir. Tenant bloğundan gelen her node isteğe bağlı `blockRef.link` içinde aynı örnek kimliğini ve kendi yerel kaynak kimliğini taşır. Eklenti blokları kopya olarak eklenir. Pano kopyası yeni tenant blok örneğine kendiliğinden bağlanmaz.

## Sonuçlar

Tek ekleme geri alınabilir bir taslak düzenlemesidir. Çakışan anahtarlar kullanıcıya gösterilir. Eski form ve sürümlerde üç alanlı `blockRef` okunabilir. Yeni kimlik eşlemesi bağlı örneğin sonraki sürümle karşılaştırılmasına olanak verir.
