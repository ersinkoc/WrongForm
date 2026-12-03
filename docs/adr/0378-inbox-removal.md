# ADR 0378 — Kayıtlı görünüm ve yanıt kaldırma

Durum: Kabul edildi

## Bağlam

Yanıtlar ve kayıtlı görünümler farklı yaşam döngülerine sahiptir. Açıkça seçilen bir silme işleminin kapsamı ve denetim izi belirlenmelidir.

## Karar

Kişisel görünümü yalnız sahibi, paylaşılan görünümü çalışma alanında yanıt düzenleyebilen kişi silebilir. Silme güncel revizyonu ve açık kullanıcı işlemini gerektirir. Görünüm kaydı kalıcı kaldırılır ve denetim kaydı eklenir.

Yanıtı kaldırma çalışma alanında `submissions:delete` gerektirir. Seçilen yanıt `deleted_at` ile gizlenir. Değerleri, ekleri ve zaman çizelgesi saklanır. Aynı işlem kaldırma olayını kaydeder. Etkin yanıt okumaları ve yeni dosya bağlantıları kaldırılan yanıtı dışarıda bırakır.

## Sonuçlar

Yalnız seçilen görünümler kalıcı kaldırılır. Yanıt kaldırma metadata değişikliğidir ve fiziksel temizlik ayrıca onaylanır.
