# ADR 1318 — Capture the published form startup state on iOS

Durum: Kabul edildi

## Bağlam

Gerçek iOS 16.0 Safari oturumu kuruldu ve ilk form alanı beklenirken zaman aşımı oluştu. Sürücü günlüğü belgeye ulaşılıp ulaşılmadığını veya başlangıç betiklerinin durumunu göstermedi.

## Karar

Tek kullanımlık iPhone provasında gezinme veya ilk alan hatası oluşursa, Safari oturumu kapanmadan önce ekran görüntüsünü ve sınırlı bir belge özetini kaydet. Özet beklenen adres eşleşmesini, alan sayısını ve aynı kökenli modüllerin yollarını içerir. Oturum çerezleri, sorgu parametreleri ve alan değerleri özete girmez. GitHub çıktıları yedi gün saklar. Tanı hataları özgün tarayıcı hatasını korur.

## Sonuçlar

Görüntü ve özet, formun başlangıç sorununun hangi aşamada oluştuğunu gösterir. iOS kabul ölçütü formun tamamlanması ve kaydedilen yanıttır.
