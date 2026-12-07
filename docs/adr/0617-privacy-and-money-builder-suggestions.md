# ADR 0617 — Gizlilik ve para hesaplaması için editör önerileri

Durum: Kabul edildi

## Bağlam

Katalog kişisel veri toplayan alanları işaretler. Para formülleri kesirli sonuçlar üretebilir.

## Karar

Builder lint katkısı etkin alan kataloğunun tip, sürüm ve PII bilgisini okuyabilir. İlk erişilebilir hassas alanda, kullanılabilir bir onay kutusunda varsayılan dilde metin bulunmuyorsa öneri üret. Sabit gizli veya kapalı kapsayıcıları tarama. Para girdilerinde ve para biçimli hesaplanan alanlarda WFX ağacındaki çarpma ve bölmeyi denetle. `round` ve `money` çağrılarının içindeki işlemleri korunmuş say.

## Sonuçlar

Öneriler alanın konumuna bağlanır. Kullanıcı metnin uygunluğuna ve hesap hassasiyetine kendisi karar verir. Yayımlama denetimi aynı kalır.
