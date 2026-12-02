# ADR 0352 — Nesne depolamada kaldığı yerden aktarım

Durum: Kabul edildi

## Bağlam

Tus istemcisi değişken boyutlu parçalar gönderir. S3 ve Azure, yerel dosya sürücüsünün konumdan kesme ve ekleme davranışını paylaşmaz. PostgreSQL kabul edilen ofseti tutar.

## Karar

Doğrudan eklemeyi desteklemeyen sürücü sıralı ve akışlı `list(prefix)` sağlar. Sunucu geçici `upl_` anahtarı altında parçayı on basamaklı başlangıç ofsetiyle yazar. Başarısız işlemden sonra aynı ofsete tekrar yazmak önceki geçici parçayı değiştirir. Okuma, yalnız doğrulanmış ardışık parçalardan istenen aralığı veya tam akışı üretir.

S3 genel amaçlı bucket ve Azure düz blob kapsamı lexicographic listelemeyi destekler. Kalıcı `fil_` nesnesi özel sürücüye doğrulanmış akışla yazılır. Onaylı geçici temizlik yalnız aynı `upl_` parça önekini kaldırır. Bkz. [S3 ListObjectsV2](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html) ve [Azure List Blobs](https://learn.microsoft.com/en-us/rest/api/storageservices/list-blobs).

## Sonuçlar

Bir aktarım parçası en çok 8 MiB olabilir. Kalıcı nesneye kopyalama akışlıdır. Kalıcı dosya ve önceki onaylı aralıklar aynı ofsetin tekrarında korunur. S3, Azure ve yerel sürücü aynı tus API'sini kullanabilir.
