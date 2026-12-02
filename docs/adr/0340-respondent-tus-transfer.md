# ADR 0340 — Özel dolduran aktarımının konumunu PostgreSQL'de tut

Durum: Kabul edildi

## Bağlam

Yükleme kesilip aynı parça yeniden gelebilir. Dosya alanının ayarları ve sahipliği dolduran oturumunun sabit yayınından okunur.

## Karar

Dolduran bearer kanıtı doğrulanır. En çok 8 MiB olan istek parçası en çok iki dakika içinde okunur. Ağ okuması veritabanı satır kilidinden önce yapılır. Parçayı yazmadan önce bearer, bağlantı ve süre tekrar denetlenir. Oturum satırı alan sayısını ve toplam 2 GiB rezervasyonu seri hâle getirir. İstek yalnız düzenlenebilir, yayımlanmış dosya veya görsel alanına bağlanır. Tekrar alanında konum dizisi kotayı alan örneğine özgü kılar.

Yazma, oturum ve aktarım kilidi altında veritabanında onaylı konumdan yapılır. Koşullu `UPDATE` yalnız başarılı depolama yazısını onaylar. Eski konum `409` döndürür ve `HEAD` ile geçerli ofset öğrenilir. Geçici nesnenin son parçası `upl_` kimliği, kalıcı özel nesneninki `fil_` kimliği taşır. İlk yükleme süresi oturumun o anki bitişidir.

İptal sahiplik kapsamındaki dosya durumunu `deleted` yapar ve rezervasyonu boşaltır. Bu görevde nesneler ve yükleme kayıtları saklanır. Sahip için iptal veya süre sonu `410`, başka bir oturum için `404` döndürür. Son bayt, dolduranın kullanabileceği bir dosya referansı üretmeden önce tamamlama denetimini bekler.

## Sonuçlar

Kesilen veya yarışan istemciler aynı baytı iki kez saklamaz. Oturumlar birbirlerinin dosya konumunu göremez. Özel veri için fiziksel silme politikası ayrı değerlendirilir.
