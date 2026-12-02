# ADR 0294 — AI önerisinde işlem seçimi ve alan farkı

Durum: Kabul edildi

## Bağlam

Kullanıcı önerideki işlemlerin bir kısmını seçebilir. Bir işlemin çıkması sonraki hedefi veya koşulu bozabilir. Kaldırılan alan sonuç şemasında görünmez.

## Karar

İnceleme seçili işlemleri kaynak şema kopyasında sıra ile uygular ve WFX hatalarını yeniden denetler. Geçersiz seçimin hata kimliği ve yolu görülür. Geçerli değişiklikler mevcut form farkı hesabıyla gösterilir.

Kaynak görünümü kaldırılan ve değişen alanları, öneri görünümü eklenen ve değişen alanları vurgular. Tasarım çerçevesi durumun renk, çizgi ve metin işaretini alır. Gerçek kayıt onaydan sonra normal taslak kuyruğuna gider.

## Sonuçlar

Kullanıcı seçimi ve etkisini yazmadan önce görür. Geçersiz veya etkisiz seçim onaylanmaz. Önizleme saklanan taslağı değiştirmez.
