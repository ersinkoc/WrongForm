# ADR 0339 — Dolduranın tus istek sözleşmesi

Durum: Kabul edildi

## Bağlam

Yükleme istemcisi bir aktarımı yeni oturum açmadan yeniden denemelidir. Protokol sınırları HTTP katmanında da belgelendirilmelidir.

## Karar

[tus 1.0](https://tus.io/protocols/resumable-upload) başlıklarında ondalık konum ve uzunluklar kullanılır. `Upload-Length` zorunludur. Metadata Base64 ile taşınır. `fieldKey` ve `name` zorunlu, `mime` boş olabilir, varsa `size` bayt olarak `Upload-Length` ile aynı olmalıdır. Tekrar alanında isteğe bağlı JSON `path` kullanılır ve son öğesi `fieldKey` ile eşleşir.

Metadata 4 KiB ile sınırlıdır. Yinelenen anahtarlar, geçersiz UTF-8 ve dosya adındaki denetim karakterleri ile yol ayraçları reddedilir. Tanınmayan metadata doğrulanır ve saklanmaz. `PATCH` ve içerikle oluşturma `application/offset+octet-stream` kullanır. Parçalar en fazla 8 MiB, toplam uzunluk en fazla 2 GiB olabilir.

`OPTIONS` desteklenen sürüm ve uzantıları açıklar. `Tus-Resumable` uyuşmazlığı `412` ve `Tus-Version` döndürür. Aktarımın `HEAD` işlemi aynı adresin `GET` işlemini açmaz. Açık API belgesinde doğrudan `head` olarak gösterilir.

## Sonuçlar

Tarayıcı dosya başına ve her parça için doğru sınırı öğrenir. İstek üstverisi başlıklara veya çıktı dosya yollarına aktarılmaz.
