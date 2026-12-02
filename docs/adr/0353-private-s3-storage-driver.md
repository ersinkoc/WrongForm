# ADR 0353 — Özel S3 depolama sürücüsü

Durum: Kabul edildi

## Bağlam

S3 uyumlu kurulumlar için özel nesne, aralık ve sayfalı liste desteği gerekir. 2 GiB yüklemeler tek süreç belleğine sığmak zorunda kalmamalıdır.

## Karar

`storage-s3`, `@aws-sdk/client-s3` ve genel amaçlı özel bir bucket kullanır. Bölge ve bucket seçilir. Uyumlu servisler için HTTP(S) endpoint ve path-style isteği yapılandırılabilir. İstemci kimlik bilgilerini AWS SDK'nın varsayılan zincirinden alır. WrongForm nesnelere genel ACL atamaz ve indirmeyi kendi imzalı ve yetkili adresiyle sunar.

8 MiB'ye kadar nesneler uzunluğu doğrulanıp tek istekle yazılır. Daha büyük nesneler en çok 8 MiB'lik parçalarla sırayla yazılır. Paylaşılan SDK okuyucusu tam uzunluğu ve akış iptalini yönetir. Başarısız multipart yazım yalnız kendi aktarım kimliğiyle iptal edilir. Bkz. [S3 multipart aktarım](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html).

## Sonuçlar

Parçalar ardışık ve son parça dışında sabit boyutlu kalır. Açık indirme veya sunucu tarafında yerel dosya kopyası gerekmez.
