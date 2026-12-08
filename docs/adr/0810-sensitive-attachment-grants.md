# ADR 0810 — Hassas ekler için yönetim indirme izni

Durum: Kabul edildi

## Bağlam

Yanıt ayrıntısındaki hassas ekler maskelenirken indirme bağlantısı ayrı yetki denetiminden geçer.

## Karar

Sunucu ekin ait olduğu yanıtın değişmez yayın şemasını okur. Hassas ek alanı içeren yayınlarda açık alanlardan doğrulanamayan dosya için ayrıca `submissions:read_sensitive` gerekir. Hassas bağlantı uygulamanın imzalı indirme yolunu kullanır. Bağlantı verildiğinde yanıt ve aktör kimliğini içeren denetim kaydı yazılır. Dosya adı ve depo anahtarı kaydedilmez.

Yanıt ayrıntısı açık projeksiyonda bulunmayan dosyanın kimliğini tarama olayında da gizler.

## Sonuçlar

Hassas ekin yönetim bağlantısı güncel çalışma alanı izinlerine göre verilir. Dosya baytlarının şifrelenmesi ve akış sırasında yetkinin yeniden doğrulanması ayrı görevlerde tamamlanır.
