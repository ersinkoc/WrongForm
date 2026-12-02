# ADR 0247 — E-posta, tarih ve dosya doğrulayıcıları

Durum: Kabul edildi

## Bağlam

Form tasarımcıları kurumsal e-posta, takvim ve dosya kurallarını doğrulama listesinden seçer. Bu kurallar form motorunun mevcut eşzamanlı doğrulama bağlamında çalışır.

## Karar

E-posta kuralı izinli DNS adlarının ASCII yazımını kullanır. Alan adı harf büyüklüğü ayırt edilmeden karşılaştırılır. İsteğe bağlı alt alan eşleşmesi nokta sınırını gerektirir. Tarih kuralı geçerli iki `YYYY-MM-DD` ucu saklar ve aralığa uçları dahil eder.

Dosya türü doğrulayıcısı standart MIME türlerinin tam değerlerini alır. Dosya boyutu kuralı pozitif bir MiB değeri alır ve bu değer WFX sayısal parametresiyle hesaplanabilir. İki kural da tek `FileRef` veya `FileRef[]` değerine uygulanır.

## Sonuçlar

Parametreler mevcut doğrulama editöründen düzenlenir ve formun yayın kilidi etkin katkıyı içerir. Önizleme ve sunucu aynı doğrulayıcı tanımlarını çalıştırır.

- [SMTP mailbox domains](https://www.rfc-editor.org/rfc/rfc5321.html)
- [RFC 3339 full dates](https://www.rfc-editor.org/rfc/inline-errata/rfc3339.html)
