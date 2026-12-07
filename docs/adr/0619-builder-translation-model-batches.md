# ADR 0619 — Model çevirisini sınırlı gruplarda doğrula
Durum: Kabul edildi

## Bağlam

Bir form çevirisi çok sayıda bağımsız metin içerir. Model yanıtında satır sırası değişebilir.

## Karar

Her hedef dil için en çok 100 metni geçici sayısal kimliklerle gönder. UTF-8 istek sınırını aşan grubu küçült. Geçerli satırları tut ve yalnız çözümlenemeyen satırları en çok iki kez daha iste. Modelden gelen yabancı kimlikleri yok say. WFX ve bağlantı korumasına ek olarak, kaynakta tam sözcük veya sözcük dizisi olarak bulunan hedef dil terimini aynen iste. Başarısız grup tüm öneriyi durdurur.

## Sonuçlar

Model form yollarını veya işlem türlerini seçmez. Kota, kullanım ölçümü ve iptal mevcut geçit üzerinden çalışır. Taslak ve sözlük bu servis tarafından değiştirilmez.
