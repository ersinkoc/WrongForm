# ADR 0609 — Yapısal form önerilerini çekirdek eklentide kaydet

Durum: Kabul edildi

## Bağlam

Form taslağında yayımlamayı engellemeyen erişilebilirlik ve düzen sorunları bulunabilir. Bunların bazıları form değerleri, model veya ağ erişimi olmadan anlaşılır.

## Karar

`core-lints`, Builder SDK ile kayıt yapan bir eklentidir. Yalnız sayfalara bağlı düğümleri tarar. Varsayılan dilde eksik veya aynı sayfada tekrarlayan etiketleri, 30 alanı aşan sayfaları, WFX sabitlerine göre gizli zorunlu alanları ve statik tek seçenekli select alanlarını öneri olarak bildirir. Gizli veri alanları etiket ve uzunluk hesabına girmez. Tekrar şablonunda her alan bir kez sayılır. Öneriler kısa Türkçe ve İngilizce metinle hedef yolu taşır.

## Sonuçlar

Taslak ve yayımlama doğrulaması ayrı çalışır. Kayıtlar tarayıcı eklenti girdisiyle yüklenebilir. Kuruluş editöründe yükleme ve önerilerin gösterimi ayrı adımda bağlanır.
