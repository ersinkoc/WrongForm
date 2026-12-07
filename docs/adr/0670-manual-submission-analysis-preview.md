# ADR 0670 — Manuel yanıt analizinin önizleme sözleşmesi

Durum: Kabul edildi

## Bağlam

Gelen kutusu, seçilen yanıt üzerinde bir analiz çalıştırıp sonucu inceleyebilmeli. Kalıcı kayıt ve uygulama ayrı bir yaşam döngüsü gerektirir.

## Karar

Kimliği doğrulanmış kullanıcı `If-Match` ile özet, sınıflandırma veya yayın ayarındaki bir dosya planını açıkça çalıştırır. Sonuç sınırlı, tipli ve `no-store` JSON olarak döner. Mevcut yanıt, etiketler ve dosyalar bu önizleme işleminde yazılmaz.

## Sonuçlar

İstemci yalnız yetkisi güncel olan yanıtın doğrulanmış sonucunu inceleyebilir. Kalıcı kayıt ve öneriyi uygulama ayrı eylemlerdir.
