# ADR 0626 — Kayıtlı çeviri değerlendirmesi
Durum: Kabul edildi

## Bağlam

Çeviri korunumu her değişiklikte deterministik olarak ölçülebilir. Yerel model değerlendirmesi ayrı bir ölçümdür.

## Karar

300 sentetik form metni Türkçe, Almanca ve Fransızca için kayıtlı çeviri yanıtlarıyla üretim doğrulayıcısından geçer. İfadeler, bağlantı hedefleri ve Unicode metin uzunluğu ölçülür. Yarım ile bir buçuk kat arasındaki uzunluk değişiklikleri olağan kabul edilir. Bunun dışı uyarı olarak raporlanır.

## Sonuçlar

Koşucu iki biçimde denetlenebilir bir rapor üretir. Kayıtlı koşu ağ veya sağlayıcı gerektirmez.
