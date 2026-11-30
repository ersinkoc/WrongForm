# 0011 — Hücre grafiği ve desen doğrulaması

Durum: Kabul edildi

## Bağlam

İfade şartnamesi grafiğin yönünü, tanılama biçimini ve düzenli ifade dilini ayrıntılandırmıyordu.

## Karar

Hücre bağımlılıkları önce bağımlılık, sonra tüketici sırasına dizilir. Çevrim yolu başladığı hücreyle kapanır. Desen denetimi yapısal kontrollerden sonra ECMAScript Unicode sözdizimini doğrular.

## Sonuçlar

Artımlı değerlendirme ters bağımlılıkları kullanabilir. Yayın denetimi desen üzerinde eşleştirme yapmaz. Çalışma zamanı eşleştirmesinin bütçesi ayrıca uygulanır.
