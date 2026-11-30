# 0087 — Tenant ve workspace izinleri

Durum: Kabul edildi

## Bağlam

Yönetim oturumu, seçili tenant'ın rolüne ve çalışma alanı yetkilerine göre hareket eder. Askıya alınan tenant'ın üyeleri başka tenant seçebilmeli ve çıkış yapabilmelidir.

## Karar

İzinler tenant'ın RLS transaction'ında tek sorgudan çözülür. Kullanıcı ve mevcut rol grant'leri kökten aşağı devralınır. `can` tenant iznini ve çalışma alanı belirtilmişse o alanın devralınmış grant'lerini denetler. Askıya alma tenant yollarında 403 üretir.

`@oxog/cachekeeper` 1.0.0 bekleyen okumaları da aynı istekte paylaşır. Önbellek, anonim ve doğrulanmış bağlamların ortak istek köküne bağlıdır. Yerel üyelik, rol, workspace ve tenant bildirimleri istekteki önbelleği geçersiz kılar. Sonraki istek veritabanından güncel durumu okur.

## Sonuçlar

HTTP profili ve oturum yetkilendirmesi aynı Postgres çözümleyicisini kullanır. Global profil ve SPA kabuğu askıya alınmış tenant üzerinden yetki vermez ve oturum yönetimini erişilebilir tutar.

[@oxog/cachekeeper npm dağıtımı](https://www.npmjs.com/package/%40oxog/cachekeeper?activeTab=versions)
