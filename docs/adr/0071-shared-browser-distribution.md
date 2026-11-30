# 0071 — Ortak tarayıcı modüllerinin paketlenmesi

Durum: Kabul edildi

## Bağlam

Eklenti girişleri React ve diğer ortak modülleri import map ile çözer. React DOM, JSX runtime ve UI aynı React örneğini kullanır.

## Karar

Sunucu build'i, Vite ile hazırlanan çok girişli ESM grafiğini `dist/browser-assets` içine alır. Manifest her modül girişini ve çıktı dosyasının SHA-256 değerini taşır. Sunucu tüm dosyaları doğrulayıp manifest özetiyle sürümlenen URL'lerden sunar. Import map, girişlerle birlikte parçaların SRI kayıtlarını içerir.

## Sonuçlar

Sunucu çalışma zamanında paketleyiciye ihtiyaç duymaz. Derleme değiştiğinde tarayıcı yeni URL'leri kullanır. Sunucu hazır dağıtımın doğrulanmış baytlarını bellekte tutar.
