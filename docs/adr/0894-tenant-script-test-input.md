# ADR 0894 — Editörde betiği geçici test verisiyle dene

Durum: Kabul edildi

## Bağlam

Betik yazarı taslağı kaydetmeden farklı JSON girdileriyle sonucu görmek ister.

## Karar

Kuruluş yönetim oturumu, düzenleyicideki kaynağı ve elle girilen JSON'u QuickJS deneme ucuna yollar. Uç, yetki ve hız sınırından sonra yalıtılmış çalıştırıcıyı kullanır. Kaynak, girdi ve sonuç bellekte kalır. Çalıştırıcı hataları sabit kodla döner.

## Sonuçlar

Sürüm kaydetme ve deneme ayrı işlemlerdir. Yönetici deneme girdisini ve JSON sonucunu editörde görebilir.
