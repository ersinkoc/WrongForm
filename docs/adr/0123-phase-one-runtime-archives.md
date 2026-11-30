# 0123 — Faz 1 çalışma zamanı paket arşivleri

Durum: Kabul edildi

## Bağlam

EnvGuard `1.0.1`, RequestKit `1.1.0` ve Mailer `1.1.1` paketleri gereken tip ve çalışma zamanı girişlerini sağlıyor. Aday arşivler temiz tüketicilerle doğrulandı. Bu sürümlerin genel npm uçları erişilebilir durumda değil.

## Karar

- Önceden doğrulanan MIT lisanslı npm arşivlerini `tooling/vendor/` altında sakla. Arşivlerin SHA-512 özetleri yayın adayı kilidindeki değerlerle eşleşir.
- Kernel EnvGuard ve RequestKit'i, SMTP eklentisi Mailer'ı göreli dosya bağımlılığıyla kurar. pnpm bütünlük denetimi uygulanır.
- EnvGuard dosyası `49bb422`, RequestKit dosyası `123e2ea` ve Mailer dosyası `c314b7b` kaynak adaylarında doğrulandı. [EnvGuard](https://github.com/ersinkoc/EnvGuard/tree/49bb422), [RequestKit](https://github.com/ersinkoc/RequestKit/tree/123e2ea), [Mailer](https://github.com/ersinkoc/Mailer/tree/c314b7b)

## Sonuçlar

Aynı dosyalar yerel, CI ve Docker kurulumunda çözülür. Yayımlanan bir sürüme geçilirken ilgili tip, güvenli bağlantı veya SMTP kabul testleri ve arşiv bütünlüğü doğrulanır.
