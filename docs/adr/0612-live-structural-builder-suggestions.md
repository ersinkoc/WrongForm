# ADR 0612 — Açık taslakta yapısal form önerileri

Durum: Kabul edildi

## Bağlam

Kural tabanlı form önerileri, kullanıcı taslak üzerinde çalışırken anlamlıdır. Katkı paketleri kuruluş bazında etkinleşir.

## Karar

Builder kataloğu etkin ve doğrulanmış `builderLints` girdileri olan eklentilerin kimliklerini döndürür. Editör öneri iletişim kutusu açılınca bu girdileri yetkili belgenin import map'inden yükler. Yüklü kurallar açık taslakla yerel olarak çalışır. Öneriler yayımlama denetimini etkilemez. Yeni ve demo kuruluşlarda kurulu `core-lints` varsayılan olarak etkinleştirilir.

## Sonuçlar

Öneriler yetkili editör oturumunda görünür ve ilgili alana veya sayfaya yönlendirir. Hatalı bir eklenti editör açılışına bağlı değildir. Model çağrısı yapılmaz.
