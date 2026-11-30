# 0120 — Platform bildirim kanalının seçilmesi

Durum: Kabul edildi

## Bağlam

Platform davetleri ve e-posta ile giriş mevcut bildirim cephesinden gönderilir. Kurulum, birinci parti taşıma sağlayıcısını SDK kaydından seçebilmelidir.

## Karar

Kurulum seçimi çekirdek eklentisinin tam katkı adını ve ayarını taşır. Kernel açılışta seçimi doğrular ve teslimde güncel registry kaydını kullanır. Sağlayıcının vld şemaları alıcı ve ayarı doğrular. Var olan doğrudan cephe, enjekte edildiğinde kurulum seçimine önceliklidir.

## Sonuçlar

API, worker ve onaylı çekirdek tüketicileri aynı seçili sağlayıcıyı kullanır. Taşıma eklentisi kendi doğrulama ve teslim ayrıntılarını yönetir.
