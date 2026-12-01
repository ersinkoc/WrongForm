# 0162 — Form kütüphanesinden düzenleyiciye geçiş

Durum: Kabul edildi

## Bağlam

Form kütüphanesinden çalışma alanına geçmek için form ayrıntısına uğramak gerekiyor. Aynı liste salt okunur üyeler tarafından da kullanılıyor.

## Karar

- Form satırında başlık ayrıntıya gider. Ayrı düğme, çalışma alanı yetkisine göre düzenleyiciyi veya salt okunur taslağı açar.
- Taslak oluşturma bildiriminde aynı bağlantı görünür. Kullanıcı bir sonraki adımı seçer.
- Düzenleyici bağlantısı tam belge yükler ve etkin kuruluşun alan modüllerini alır. Arama, durum filtresi ve cursor sayfalaması mevcut API'yi kullanır.

## Sonuçlar

Düzenleyici işleri ve form meta verisi aynı listeden açılabilir. Mevcut kuruluş kapsamı ve çalışma alanı izinleri iki girişte de geçerlidir.
