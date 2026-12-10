# ADR 1299 — iOS 16'da katılımcı adreslerini doğrula

Durum: Kabul edildi

## Bağlam

İmzalı dosya adresi ve yönlendirme makbuzunun SDK şeması, Safari 17 ile eklenen `URL.canParse()` çağrısına bağlıydı. iOS 16.0 katılımcı tabanında bu çağrı bulunmaz.

## Karar

SDK aynı mutlak HTTP ve HTTPS biçim denetimini uygular ve adresin ayrıştırılabilirliğini `URL` kurucusuyla sınar. Denetim geçerse özgün adres döner. Sunucudaki yönlendirme origin listesi ve imzalı dosya yetkisi geçerlidir.

## Sonuçlar

Regresyon testi `URL.canParse()` bulunmayan ortamda makbuzu ve imzalı dosya erişimini doğrular. Bozuk ve göreli adresler şema hatası olarak döner.
