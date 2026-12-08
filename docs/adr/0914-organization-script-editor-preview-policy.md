# ADR 0914 — Betikli formun yetkili yönetim önizlemesi

Durum: Kabul edildi

## Bağlam

Form düzenleyicisinin etkileşimli önizlemesi ve yönetimde yanıt düzenleme, form kurallarını tarayıcıda hesaplar. ADR 0909 ziyaretçi belgelerini kapsar.

## Karar

Form düzenleme yetkisi doğrulanan betikli formun özel önizleme belgesine, yalnız taslağın kullandığı etkin fonksiyon kaynakları ve WebAssembly derleme izni verilir. Yönetimde yanıt düzenleyicisi bu izni yalnız yanıt düzenleme yetkisi ve gerekiyorsa hassas yanıt erişimi doğrulandıktan sonra, ilgili yayının sabit fonksiyonlarıyla alır.

Belgeye izni yalnız sunucu atar. Sayfa kapsamı kuruluş ve forma bağlanır. Kaynak ilk HTML yerine aynı kökenli, yetkili ve önbelleksiz JSON yanıtında taşınır. Kullanılmayan kaynaklar bu akışa girmez.

Taslak belge yolu `/admin/forms/{id}/builder/preview` olur. `GET /api/v1/forms/{id}/draft/preview-functions` aynı tarayıcı girişinin ilgili formu düzenleme yetkisini yeniden kontrol eder ve kaydedilen taslağın revizyonunu kaynaklarla gönderir.

## Sonuçlar

Editör önizlemesi yayımlanacak kuralları aynı motorla hesaplayabilir. Yanıt düzenleyicisi geçmiş yayının sürümünü korur.
