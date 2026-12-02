# ADR 0354 — Özel Azure Blob depolaması

Durum: Kabul edildi

## Bağlam

Azure Blob ile özel kalıcı nesne, aralık ve sayfalı kayıt desteği gerekir. Yarım yazım daha önce doğrulanan nesneyi değiştiremez.

## Karar

`storage-azure`, `@azure/storage-blob` üzerinden özel container ve kurulum bağlantı bilgisi kullanır. 8 MiB'ye kadar nesneler tam boyut doğrulanınca tek yazımla yüklenir. Daha büyük nesneler aynı uzunluktaki, denemeye özgü kimliklerle 8 MiB'lik bloklar halinde gönderilir. Sunucu akışın bittiğini ve boyutu doğrulayınca blok listesini gönderir.

Kesilen yazım eski blobu değiştirmez. Tamamlanmamış blokları Azure kendi geçici blok yaşam döngüsüyle kaldırır. Bkz. [Azure Put Block](https://learn.microsoft.com/en-us/rest/api/storageservices/fileservices/put-block). İndirme, WrongForm'un kısa süreli yetkili adresinden yapılır.

## Sonuçlar

Tutarlı aralık okuma ve blob listesi sağlanır. Doğrulanan kalıcı dosyalar ve ayrı geçici tus parçaları aynı özel container'da saklanabilir.
