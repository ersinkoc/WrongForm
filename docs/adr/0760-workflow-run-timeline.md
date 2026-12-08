# ADR 0760 — Akış çalıştırmasının zaman çizelgesi

Durum: Kabul edildi

## Bağlam

Yanıt kutusu çalıştırmayı özetliyor. Operatörün tamamlanan ve bekleyen adımları kaydedildikleri sırayla inceleyebilmesi gerekiyor.

## Karar

Ayrıntı rotası çalışma alanında `submissions:read` ve `workflows:manage` ister. Çalıştırmanın bağlı olduğu yayın adlarını ve kalıcı durumundaki adım zamanlarını, sonuç anahtarlarını ve varsa ürün hata kodunu döndürür. Adımlara ait giriş, çıktı, üye kimliği ve eklenti hatası döndürülmez.

## Sonuçlar

Eski çalıştırmalar yeni taslaklardan etkilenmez. Yanıt kutusu bilgiyi gerektiğinde yükler.
