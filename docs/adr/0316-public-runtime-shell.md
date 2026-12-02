# ADR 0316 — Doldurma uygulamasının yayın belgesi

Durum: Kabul edildi

## Bağlam

Dolduran sayfa başına bir React başlangıcı ve kendi yayın sürümüne ait eklenti haritası alır. Yayın, HTML açıldıktan sonra değişebilir.

## Karar

Kurulu runtime dağıtımı açık form için CSP nonce'lu HTML ve `/_runtime/assets/` altında derleme dosyalarını sunar. Import map yalnız yayının kilit sürümlerini ve ortak modülleri içerir. Belge form sürümünü meta alanında taşır. İlk oturum isteği bu sürümü bildirir, fark olduğunda `409` alınır ve yeni belge açılabilir.

React başlangıcı bir belge için tek istek üretir. Adres tarayıcının konumundan okunur, yönetim çerezleri gönderilmez ve oturum kanıtı URL'ye yazılmaz. Kapalı ve bulunamayan adresler durum belgesini korur.

## Sonuçlar

Başlangıç ile modül haritası aynı sürüme dayanır. Varsayılan dağıtım runtime dosyalarını admin dosyalarıyla birlikte taşır. Ortak favicon runtime derlemesinde özetli bir dosya olarak sunulur.
