# ADR 0646 — Görsel sayfa yanıtında açık koordinatlar

Durum: Kabul edildi

## Bağlam

Yerel görsel model ilk örnekte gerçek alan etiketlerini okudu ancak başlıkları alan saydı, tüm türleri kısa metne çevirdi ve kutu yazmadı.

## Karar

İkinci sürüm, başlığı düz alan listesinden ayırır. Alan tipi örnekleri bölgesel anlamı değiştirmeden genel türleri açıklar. Seçilen giriş kutusu, 0–1.000 ölçeğinde dört tam sayı veya bilinmeyen konumda null olarak bildirilir. Sunucu geçerli kutuları mevcut 0–1 biçimine ve bitişik bölümlere çevirir.

## Sonuçlar

İstemci ve kayıtlı iş önerilerinin biçimi korunur. Ölçüm, alan bulma, tip ve koordinat doğruluğunu sentetik kağıt örneklerinde ayrı ayrı izler.
