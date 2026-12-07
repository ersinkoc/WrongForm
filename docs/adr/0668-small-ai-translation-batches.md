# ADR 0668 — AI çevirisinde daha küçük üretim grupları

Durum: Kabul edildi

## Bağlam

Yüz satırlık ilk yerel referans grubu sağlayıcının metin süresi içinde tamamlanmadı. Bir gruptaki satırların tamamı bu yüzden kayboldu.

## Karar

Üretim, bağlam bayt sınırını koruyarak bir çağrıda en çok 20 metin gönderir. Bozuk ve eksik satırlar yalnız kendi gruplarında yeniden istenir. Referans değerlendirmesi aynı üretim sınırını kullanır ve raporda grup boyutunu belirtir.

## Sonuçlar

Küçük formlar tek istekle çevrilebilir. Geniş seçimler daha çok kısa çağrı gerektirir. Çeviri korumaları ve yayınlanan çıktı sözleşmesi korunur.
