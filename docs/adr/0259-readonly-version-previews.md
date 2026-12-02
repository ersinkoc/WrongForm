# ADR 0259 — Yayımlanmış sürümlerin salt okunur önizlemesi

Durum: Kabul edildi

## Bağlam

Alan farkı listesi yapısal değişikliği özetler. Formun görünümünü karşılaştırmak için iki kayıtlı sürüm aynı ekranda okunur.

## Karar

Karşılaştırma dialogu seçilen iki değişmez sürümü mevcut `forms:read` uçlarıyla alır. Salt okunur renderer her sürümün kendi şemasını ve dilini kullanır. Sayfa seçimi iki tarafta bağımsızdır. Dar ekranda kartlar üst üste yerleşir.

Etkin istemci eklenti katkıları var olan doğrulanmış modül yoluyla yüklenir. Etkin katkı eski bir node tipini desteklemiyorsa ilgili önizleme durum gösterir. Yapısal karşılaştırma erişilebilir kalır.

## Sonuçlar

Önizleme cevap, taslak, yayın veya dosya yazımı yapmaz. Geçmiş şema, sürüm özeti ve kilit API'den aynı kalır.
