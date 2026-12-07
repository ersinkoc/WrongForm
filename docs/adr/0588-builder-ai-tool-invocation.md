# ADR 0588 — Builder sohbetinde eklenti aracı

Durum: Kabul edildi

## Bağlam

Tipli eklenti kataloğu builder sohbetine destek araçları sunabilir. Sağlayıcı işlev adları ortak biçim kullanmalı ve çalışma kapsamı izinli taslakla sınırlı olmalı.

## Karar

Form düzenleme ve AI iznine sahip sohbet istekleri etkin eklentilerden en çok 16 araç sunar. Sağlayıcı için nitelikli addan kararlı bir işlev adı oluşturulur. Eklenti aracı bir yanıtta en çok bir kez çağrılır ve çalıştırılmadan önce etkinlik ile Vld girişi denetlenir.

Araç taslağın kopyasını ve iptal sinyalini alır. Sunucu 10 saniye sonunda sonucu beklemeyi bırakır. Geçerli JSON çıktı 16 KiB içinde modelin devam mesajına eklenir. Form önerilerinin mevcut gözden geçirme adımı geçerlidir.

## Sonuçlar

Example Hello aracı sohbet için bağlanabilir. Plugin çalışma bağlamı mevcut kuruluş ve eklenti yetkileriyle kullanılır.
