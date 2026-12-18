# ADR 0270 — Düzenleyicide blok sürümü kaydetme ve uygulama

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Kitaplıktaki bir bloğu yeniden kullanmak, kaynak seçimini güncellemek ve bağlı form örneğini yeni sürüme geçirmek ayrı düzenleyici eylemleridir.

## Karar

Blok kitaplığının seçim sekmesi yeni kayıt veya mevcut tenant bloğunda yeni sürüm kaydedebilir. Mevcut sürüm ve ETag birlikte denetlenir. Düzenleyici bağlı alan seçildiğinde etkin katalogdan kaynak sürümünü okur ve daha yeni sürümü gösterir.

Uygulama diyaloğu seçilen sürümü, işlem etkisini ve taslak revizyonunu gösterir. Onay oluşturulan planı `mode: 'exact'` ile gönderir. Arada değişiklik varsa güncel plan yeniden incelenir.

Bağlı blok bilgisi denetçide alan metni editöründen ayrı bileşen kimliğiyle kalır. İkisi de seçilen alanın kimliğine göre sıfırlanabilir.

## Sonuçlar

Kaynak değişikliği bekleyen form örneklerine kullanıcı onayıyla ulaşır. Ayrılmış örneklere güncelleme sunulmaz. Yayımlanmış form sürümleri ve kaynak blok geçmişi tutulur.
